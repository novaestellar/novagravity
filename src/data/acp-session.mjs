/**
 * One ACP session against the Antigravity CLI.
 *
 * The agent and the client both send messages, so the session has to pair
 * each request with its reply while routing the notifications that arrive in
 * between. That pairing is what this class does.
 *
 * The transport is injected, so every rule here is provable without the CLI
 * installed: the handshake, the session, the prompt, the tool calls and the
 * permission requests.
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  acpPermissionOptions,
  buildAcpCancel,
  buildAcpInitialize,
  buildAcpPrompt,
  buildAcpSessionNew,
  buildAcpSetConfigOption,
  buildAcpSetModel,
  classifyAcpToolCall,
  parseAcpMessage
} from './acp-protocol.mjs';
import { isDefiniteQuotaRefusal } from './quota-fallback.mjs';

// The openings a refusal can start with. While the answer is still a prefix
// of one of these (or already reads as a refusal), its chunks are held back:
// streaming them and then discovering they were a refusal would show the
// refusal to the caller as if it were answer content.
const REFUSAL_OPENINGS = [
  'your ai credits',
  'your credits',
  '5-hour third-party',
  'third-party quota',
  'third-party usage',
  'quota reached',
  'individual quota',
  'resource_exhausted',
  'resource has been exhausted',
  'usage limit reached',
  'switch to gemini models',
  'quota exceeded',
  'rate limit',
  'you have reached',
  "you've reached",
  'too many requests',
  '⚠ third-party',
  '⚠'
];

function couldBeRefusalPrefix(text) {
  const message = String(text || '').trim().toLowerCase();
  if (!message) return true;
  if (isDefiniteQuotaRefusal(message)) return true;
  if (message.length > 500) return false;
  return REFUSAL_OPENINGS.some((opening) => opening.startsWith(message));
}

/**
 * The agent's stop reason as an OpenAI finish reason.
 */
export function classifyStopReason(stopReason) {
  switch (String(stopReason || '')) {
    case 'max_tokens':
      return 'length';
    case 'refusal':
      return 'content_filter';
    default:
      return 'stop';
  }
}

export class AcpSession {
  /**
   * @param {object} options
   * @param {object} options.transport - something with send(message) and
   *   onMessage(listener). The listener receives a raw line.
   * @param {Function} [options.executor] - runs a tool: (name, args) => value.
   * @param {Function} [options.permissionHandler] - decides a permission:
   *   (request) => { allowed, optionId }.
   * @param {number} [options.timeoutMs] - how long a request may wait.
   */
  constructor({ transport, executor = null, permissionHandler = null, timeoutMs = 600_000, abortGraceMs = 10_000 } = {}) {
    this.transport = transport;
    this.executor = executor;
    this.permissionHandler = permissionHandler;
    this.timeoutMs = timeoutMs;
    this.abortGraceMs = abortGraceMs;

    this.sessionId = null;
    this.nextId = 1;

    // Requests waiting for their reply, keyed by id.
    this.pending = new Map();
    // Notifications that arrived while a prompt was running.
    this.updates = [];
    this.toolCalls = [];
    this.text = '';
    this.promptDone = null;
    // Chunks withheld while the answer could still be a quota refusal, and
    // whether the answer has started streaming as normal content.
    this.bufferedChunks = [];
    this.streamingText = false;
    // One prompt at a time. The pool hands the same session to concurrent
    // requests of one conversation, and the text, the tool calls and the
    // refusal flag are fields of the session: two prompts at once would
    // overwrite each other's answer.
    this.promptQueue = Promise.resolve();

    transport.onMessage((line) => this.handleLine(line));

    // The agent process can die mid-turn. Without this the session would look
    // alive and every request on it would wait for the whole timeout.
    transport.onExit?.((code) => this.handleExit(code));
  }

  /**
   * The agent process ended.
   *
   * The session is dead (the pool replaces it), and every request waiting for
   * its reply is failed at once instead of hanging until the timeout.
   */
  handleExit(code) {
    this.dead = true;
    const reason = Number.isFinite(code) ? ` (code ${code})` : '';
    for (const [id, waiter] of this.pending) {
      this.pending.delete(id);
      waiter.reject(new Error(`the agent process exited${reason}`));
    }
  }

  handleLine(line) {
    const message = parseAcpMessage(line);
    if (!message) return;

    if (message.kind === 'result' || message.kind === 'error') {
      const waiter = message.id !== null ? this.pending.get(message.id) : null;
      if (waiter) {
        this.pending.delete(message.id);
        if (message.kind === 'error') {
          waiter.reject(new Error(message.message || 'the agent returned an error'));
        } else {
          waiter.resolve(message);
        }
        return;
      }
    }

    if (message.kind === 'update') {
      this.handleUpdate(message);
      return;
    }

    if (message.kind === 'permission') {
      void this.handlePermission(message);
      return;
    }

    // The agent may ask the client for file access instead of using its own
    // tools. The client advertised the capability, so it has to answer:
    // a request left open keeps the agent waiting for its whole timeout.
    if (message.kind === 'request') {
      this.handleClientRequest(message);
    }
  }

  /**
   * A request from the agent for something the client does.
   *
   * The file read and write are what the handshake advertised. A relative
   * path is resolved against the session's workspace, and nothing is
   * assumed about the path being inside it: the agent already reads and
   * writes files with its own tools under the same user, so refusing
   * outside paths here would only break a legitimate request.
   *
   * Everything else - a terminal - is answered with an error, at once,
   * rather than left open.
   */
  handleClientRequest(message) {
    const params = message.params || {};

    const reply = (result) => this.transport.send({ jsonrpc: '2.0', id: message.id, result });
    const fail = (code, text) => this.transport.send({ jsonrpc: '2.0', id: message.id, error: { code, message: text } });

    const resolvePath = (value) => {
      const raw = String(value || '').trim();
      if (!raw) return null;
      return path.isAbsolute(raw) ? raw : path.resolve(this.cwd || process.cwd(), raw);
    };

    try {
      if (message.method === 'fs/read_text_file') {
        const target = resolvePath(params.path);
        if (!target) return fail(-32602, 'fs/read_text_file needs a path');

        const text = fs.readFileSync(target, 'utf8');
        const lines = text.split('\n');
        const start = Number.isInteger(params.line) && params.line > 0 ? params.line - 1 : 0;
        const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : null;

        return reply({ content: (limit ? lines.slice(start, start + limit) : lines.slice(start)).join('\n') });
      }

      if (message.method === 'fs/write_text_file') {
        const target = resolvePath(params.path);
        if (!target) return fail(-32602, 'fs/write_text_file needs a path');
        if (typeof params.content !== 'string') return fail(-32602, 'fs/write_text_file needs the content');

        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, params.content, 'utf8');
        return reply(null);
      }

      return fail(-32601, `the client does not implement ${message.method}`);
    } catch (error) {
      return fail(-32603, String(error?.message || error).slice(0, 200));
    }
  }

  handleUpdate(message) {
    if (message.sessionUpdate === 'agent_message_chunk' && message.text) {
      this.text += message.text;
      if (this.streamingText) {
        this.promptDone?.onText?.(message.text);
        return;
      }

      // A quota refusal is the CLI's answer when the account cannot serve
      // the model. It is not content: the caller has to see a failure so it
      // can move to another account, and streaming it would show the
      // refusal as if it were the answer. Until the answer is clearly not a
      // refusal notice, keep the chunks here and decide from the whole text
      // - a normal explanation that quotes "rate limit" must stream intact.
      this.bufferedChunks.push(message.text);
      if (!couldBeRefusalPrefix(this.text)) {
        this.streamingText = true;
        const pending = this.bufferedChunks;
        this.bufferedChunks = [];
        for (const chunk of pending) this.promptDone?.onText?.(chunk);
      }
      return;
    }

    // The model's reasoning is not the answer, but it is output: the caller
    // shows it in its own thinking panel when it asked for it. It is kept
    // out of this.text so a refusal check never reads it as the answer.
    if (message.sessionUpdate === 'agent_thought_chunk' && message.text) {
      this.promptDone?.onReasoning?.(message.text);
      return;
    }

    if (String(message.sessionUpdate || '').includes('tool')) {
      const classified = classifyAcpToolCall({ toolName: message.toolName, args: message.args });

      // A tool is reported twice: once when it starts and once when it
      // finishes. The finished frame replaces the started one, so the caller
      // sees the call once.
      const existingIndex = this.toolCalls.findIndex(
        (call) => call.toolCallId && call.toolCallId === message.toolCallId
      );

      if (classified.kind === 'mcp-call' && message.status === 'in_progress' && this.executor) {
        const entry = {
          toolCallId: message.toolCallId,
          name: classified.tool,
          arguments: classified.arguments,
          status: message.status
        };
        if (existingIndex >= 0) this.toolCalls[existingIndex] = entry;
        else this.toolCalls.push(entry);
        // The agent called one of the caller's tools. The result goes back
        // through the MCP server, not through this session.
        void this.executor(classified.tool, classified.arguments);
        return;
      }

      if (classified.kind === 'native') {
        const entry = {
          toolCallId: message.toolCallId,
          name: classified.tool,
          arguments: classified.arguments,
          status: message.status,
          native: true
        };
        if (existingIndex >= 0) this.toolCalls[existingIndex] = entry;
        else this.toolCalls.push(entry);
      }
      return;
    }

    this.updates.push(message);
  }

  async handlePermission(message) {
    let decision = { allowed: false, optionId: null };
    if (typeof this.permissionHandler === 'function') {
      try {
        decision = (await this.permissionHandler({
          toolCallId: message.toolCallId,
          toolName: message.toolName,
          args: message.args,
          options: message.options
        })) || decision;
      } catch {
        decision = { allowed: false, optionId: null };
      }
    }
    this.transport.send({ jsonrpc: '2.0', id: message.id, result: acpPermissionOptions(decision) });
  }

  request(message) {
    // The id comes from the session, not from the caller: the agent answers
    // by id, and a fixed id would collide with the permission requests the
    // agent sends in the other direction.
    const id = this.nextId++;
    const payload = { ...message, id };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`the agent did not answer request ${id} within ${this.timeoutMs}ms`));
      }, this.timeoutMs);

      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });

      this.transport.send(payload);
    });
  }

  /**
   * The handshake and the session.
   *
   * When a conversation id is known, the session is loaded instead of
   * created. The agent is stateless between processes, so a tool call's
   * second turn has to resume the conversation the first turn started -
   * otherwise the agent would ask for the tool again.
   *
   * `systemPromptAppend` is an instruction the agent adds to its own system
   * prompt. The CLI declares it (`_meta.antigravity.systemPrompt.append`) and
   * accepts it on both the create and the load request.
   */
  async start({ cwd, mcpServers = [], resumeConversationId = null, model = null, systemPromptAppend = null } = {}) {
    // The workspace, for the file requests the agent sends the client: a
    // relative path it names is relative to where the session runs.
    this.cwd = cwd || null;
    const handshake = await this.request(buildAcpInitialize());

    const append = String(systemPromptAppend || '').trim();
    const meta = append ? { _meta: { antigravity: { systemPrompt: { append } } } } : {};

    let session = null;
    this.resumeFailed = false;
    if (resumeConversationId) {
      try {
        const loaded = await this.request({
          jsonrpc: '2.0',
          method: 'session/load',
          params: { sessionId: resumeConversationId, cwd, mcpServers, ...meta }
        });
        // The agent answers a load it cannot do with an error result rather
        // than a failure. A session without an id is no session, so a fresh
        // one is started instead.
        if (loaded?.sessionId) session = loaded;
      } catch {
        session = null;
      }
      // The conversation could not be loaded, so the fresh session has no
      // memory of it. The caller has to know: it may have sent only the new
      // messages, and those alone would arrive without context.
      if (!session) this.resumeFailed = true;
    }

    if (!session) {
      session = await this.request(buildAcpSessionNew({ cwd, mcpServers, systemPromptAppend: append }));
    }
    this.sessionId = session.sessionId || null;
    this.models = session.models || null;
    this.agentCapabilities = handshake.agentCapabilities || null;

    // The session has to be told which model to answer with. Without it the
    // agent uses its own default, so a caller asking for one model would be
    // answered by another - and a caller asking for a model the agent does
    // not know would get a successful answer from the wrong model instead
    // of a failure.
    if (model) {
      await this.setModel(model);
    }

    return { sessionId: this.sessionId, models: this.models, agentCapabilities: this.agentCapabilities };
  }

  /**
   * Tell the session which model to use.
   *
   * A model the agent does not know is an error. It has to be: a silent
   * fallback to the default model would answer the wrong question and look
   * like a success, and a caller that routes through a list of models
   * would never move on to the next one.
   */
  async setModel(modelId) {
    const name = String(modelId || '').trim();
    if (!name) return null;

    const request = buildAcpSetModel({ sessionId: this.sessionId, modelId: name });
    await this.request(request);
    this.model = name;
    return name;
  }

  /**
   * The thinking level of the session.
   *
   * The level is what makes the model emit its reasoning at all: at the
   * default low level it mostly does not. The caller's effort is mapped to
   * the agent's levels; a level the agent does not offer is not sent.
   */
  async setThoughtLevel(level) {
    const value = String(level || '').trim();
    if (!value) return null;
    if (this.thoughtLevel === value) return value;

    const request = buildAcpSetConfigOption({ sessionId: this.sessionId, configId: 'thought_level', value });
    if (!request) return null;
    await this.request(request);
    this.thoughtLevel = value;
    return value;
  }

  /**
   * One turn.
   *
   * `onText` receives each chunk as it arrives, so a caller can stream.
   * `signal` is the caller's abort: when it fires, the agent is told to
   * stop working on this turn instead of being left to its timeout.
   *
   * Turns of one session run one after another: the answer is kept in the
   * session's own fields, so a second turn starting while the first is still
   * running would read the first one's text as its own.
   */
  prompt(text, options = {}) {
    const run = this.promptQueue.then(() => this.runPrompt(text, options));
    this.promptQueue = run.catch(() => {});
    return run;
  }

  async runPrompt(text, {
    onText = null,
    onReasoning = null,
    images = [],
    signal = null,
    // The turn's lifetime, hooked to this prompt exactly: it opens after the
    // previous prompt of the session finished and closes when this one
    // settles, so the calls of one turn can never be read by another.
    onTurnStart = null,
    onTurnEnd = null
  } = {}) {
    if (this.dead) throw new Error('the session is closed');
    this.text = '';
    this.toolCalls = [];
    this.refused = false;
    this.bufferedChunks = [];
    this.streamingText = false;
    this.promptDone = { onText, onReasoning };

    let turn = null;
    try {
      turn = typeof onTurnStart === 'function' ? onTurnStart() : null;
    } catch { /* the turn is optional; the answer still runs */ }

    const cancel = () => {
      try {
        this.transport.send(buildAcpCancel({ sessionId: this.sessionId }));
      } catch { /* the agent is gone; the timeout will settle the request */ }
    };
    // The agent usually answers a cancelled prompt at once, and the session
    // stays usable. If it does not, waiting for its whole timeout would keep
    // the session busy and every later turn would queue behind a turn nobody
    // wants. So the abort starts a grace period: after it, the turn fails and
    // the session is retired (the pool drops a dead one).
    let abortTimer = null;
    const onAbort = () => {
      cancel();
      if (abortTimer) return;
      abortTimer = setTimeout(() => {
        this.dead = true;
        for (const [id, waiter] of this.pending) {
          this.pending.delete(id);
          waiter.reject(new Error('the caller aborted the turn and the agent did not stop'));
        }
        try { this.transport.close?.(); } catch {}
      }, this.abortGraceMs);
    };
    if (signal) {
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    let result;
    try {
      result = await this.request(buildAcpPrompt({ sessionId: this.sessionId, prompt: text, images }));
      if (!this.streamingText) {
        if (isDefiniteQuotaRefusal(this.text)) {
          this.refused = true;
          this.bufferedChunks = [];
        } else {
          this.streamingText = true;
          const pending = this.bufferedChunks;
          this.bufferedChunks = [];
          for (const chunk of pending) this.promptDone?.onText?.(chunk);
        }
      }
    } finally {
      this.promptDone = null;
      if (abortTimer) clearTimeout(abortTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      // The turn is closed even when the prompt failed: a cancelled or
      // broken turn must not leave its calls behind for the next one.
      try { onTurnEnd?.(turn); } catch {}
    }

    const usage = result.usage || {};

    return {
      text: this.text,
      finishReason: classifyStopReason(result.stopReason),
      stopReason: result.stopReason || null,
      // The answer was a quota refusal, not content. The caller uses this
      // to move to another account instead of returning it to the client.
      refused: this.refused === true,
      toolCalls: this.toolCalls,
      // The agent's conversation id, so the next turn can resume it.
      conversationId: result.conversationId || this.sessionId || null,
      usage: {
        prompt_tokens: usage.inputTokens ?? 0,
        completion_tokens: usage.outputTokens ?? 0,
        total_tokens: usage.totalTokens ?? 0,
        cached_tokens: usage.cachedReadTokens ?? 0,
        reasoning_tokens: usage.thoughtTokens ?? 0
      }
    };
  }

  /**
   * Tell the agent the turn is over.
   */
  close() {
    for (const [, waiter] of this.pending) {
      waiter.reject(new Error('the session was closed'));
    }
    this.pending.clear();
    this.transport.close?.();
  }
}
