/**
 * Running a request through the agent.
 *
 * This is where the two transports meet. The print transport is proven and
 * cheap; the ACP transport carries the caller's tools.
 *
 * Both hand back the same shape, so the route above them does not have to
 * know which one ran.
 */

import { AcpProcessTransport } from './acp-transport.mjs';
import { AcpSession } from './acp-session.mjs';
import { thoughtLevelFor } from './acp-protocol.mjs';
import { agyStreamToChunks } from './agy-bridge.mjs';
import { buildAgentRequest, normalizeAgentResult } from './agent-transport.mjs';
import { runAgy } from './agy-runner.mjs';
import { selectTransport } from './transport.mjs';
import { SessionPool } from './session-pool.mjs';
import { toAgyModelName } from './catalog-merge.mjs';
import { setSessionTools, beginToolTurn, takeTurnToolCalls, endToolTurn } from '../routes/mcp.mjs';
import { PENDING_MARKER } from './mcp-tools.mjs';

// What the agent is told when the request carries the caller's tools.
//
// The agent has tools of its own - run_command, read_file, ... - and since it
// runs in the caller's folder they see the same workspace. The ones that
// write or run a command are refused by default (allowCallerTools): the
// caller owns that execution and its permission, and it offered its own tools
// for it. The read-only ones are allowed, so a model that reaches for a file
// directly is not left without any way to look.
//
// The instruction goes through the agent's system-prompt append, so it is not
// part of the user's message and does not read as one.
export function callerToolsSteering() {
  const commands = agentCommandsAllowed()
    ? 'Your built-in command tool (run_command) is allowed in this deployment; the tools that write files are refused.'
    : 'Your built-in tools that write files or run commands (run_command, write_file and the like) are refused; the read-only ones (read_file, list_directory) may be used to look at the workspace, which is the caller\'s folder.';

  return [
    'You are running behind a gateway that forwards a caller\'s tools.',
    'Use the tools provided by the "novagravity" MCP server (call them through call_mcp_tool) for anything that changes files or runs commands.',
    commands,
    'The caller runs its tools in its own workspace, so they are the only way to change the user\'s files.'
  ].join(' ');
}

// The default text, for anything that reads it without a request.
export const CALLER_TOOLS_STEERING = callerToolsSteering();

// The agent's own tools that only read. They are safe to allow: they run in
// the caller's folder and change nothing. Anything not named here - a write, a
// command, a web tool - is refused unless the operator allows commands.
const READ_ONLY_AGENT_TOOLS = new Set([
  'read_file',
  'read_multiple_files',
  'list_directory',
  'list_dir',
  'search_files',
  'grep',
  'glob',
  'find_files'
]);

const COMMAND_AGENT_TOOLS = /^(run_command|run_terminal_command|execute_command)$/;

/**
 * Whether the operator lets the agent run its own commands.
 *
 * Off by default. A command the agent runs is a command nobody approved: the
 * caller's approval flow covers the caller's tools, not the agent's own. An
 * operator who wants the full Antigravity behavior - the agent working on the
 * machine by itself - turns it on with the environment variable.
 */
export function agentCommandsAllowed() {
  return /^(1|true|yes)$/i.test(String(process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS || '').trim());
}

/**
 * The permission decision for a tool the agent wants to use.
 *
 * The agent asks before it uses a tool, and the CLI's default is to ask
 * ("request-review"). There is nobody at the keyboard to answer, so the
 * gateway answers for itself.
 *
 * The caller's own tools are allowed. The caller asked for them, the
 * gateway passed them to the agent, and the caller runs them - refusing
 * would break the tool call and produce an answer that says the permission
 * was denied instead of the tool's result.
 *
 * The agent's read-only tools are allowed too: it runs in the caller's
 * folder, so a read sees the same workspace, and reading changes nothing.
 *
 * Everything else is refused: a write, a command, a tool on another server.
 * Those are not what the caller asked for, and a tool that nobody approved
 * should not run because a request went unanswered.
 *
 * The option the agent offers is picked by id, so the answer names a real
 * option rather than a made-up one.
 */
export function allowCallerTools({ toolName, options = [] } = {}) {
  const name = String(toolName || '');

  // The caller's tools travel through the MCP server under one name. The
  // agent calls that one tool with the server and the tool in its
  // arguments.
  const isCallerTool = name === 'call_mcp_tool';
  const isReadOnlyAgentTool = READ_ONLY_AGENT_TOOLS.has(name);
  // A command is the operator's call. Off by default, because nobody
  // approves what the agent runs on its own.
  const isAllowedCommand = COMMAND_AGENT_TOOLS.test(name) && agentCommandsAllowed();

  if (!isCallerTool && !isReadOnlyAgentTool && !isAllowedCommand) {
    return { allowed: false, optionId: null };
  }

  const allow = options.find((option) => /allow|approve|accept|yes/i.test(String(option?.optionId || option?.name || '')));
  const optionId = allow?.optionId || allow?.name || null;

  return { allowed: Boolean(optionId), optionId };
}

// The agent processes, one per live conversation.
//
// Starting the agent costs a couple of seconds, and an agent loop asks for
// many turns in a row, so a conversation that is still alive keeps its
// process. The pool drops a session that died, one whose tool list changed,
// and one that has been idle for too long.
const agentPool = new SessionPool({
  maxIdleMs: Number(process.env.NOVAGRAVITY_AGENT_SESSION_IDLE_MS || 5 * 60_000),
  maxSessions: Number(process.env.NOVAGRAVITY_AGENT_MAX_SESSIONS || 4),
  sweepIntervalMs: Number(process.env.NOVAGRAVITY_AGENT_SWEEP_INTERVAL_MS || 30_000)
});

// PIDs spawned during session startup before SessionPool stores the entry.
const pendingPids = new Set();

/**
 * The PIDs of the agent processes the pool currently owns, is starting, or is
 * draining after a drop.
 *
 * The orphan reaper uses this list so a tracked session is never mistaken
 * for a leftover process.
 */
export function agentPoolPids() {
  const pids = new Set(pendingPids);
  for (const pid of agentPool.activePids()) pids.add(pid);
  return [...pids];
}

/**
 * What the pool holds, for the dashboard.
 */
export function describeAgentPool() {
  return {
    sessions: agentPool.size,
    maxSessions: agentPool.maxSessions,
    maxIdleMs: agentPool.maxIdleMs
  };
}

/**
 * Drop the pooled session of a conversation.
 *
 * The caller rewrote its history, so the session's memory of it is stale:
 * the next request must start fresh instead of resuming it.
 */
export function dropAgentSession(conversationKey) {
  if (conversationKey) agentPool.drop(conversationKey);
}

/**
 * The print transport: one agy run, one response.
 *
 * The whole answer arrives as a string, so it cannot be streamed. The tool
 * calls it reports are the agent's own tools.
 *
 * The agent is stateless between processes, but it keeps its conversations on
 * disk, so a conversation can be resumed. Resuming is what saves the start
 * up: a second turn of the same conversation does not pay for it again.
 */
async function runViaPrint({ prompt, model, systemPrompt, conversationId, effort, cwd, signal, onSent, promptChunks = null, fullPromptChunks = null }) {
  const startedAt = Date.now();

  // One `agy -p` run takes one prompt, and the prompt travels on the command
  // line: Windows caps that at about 32k characters (`spawn ENAMETOOLONG` was
  // measured at 300k). So the pieces are much smaller here than on the ACP
  // path, and a long history costs several runs. Each run resumes the
  // conversation the previous one started, and the last piece is the answer
  // that comes back.
  const selected = promptChunksFor({ promptChunks, fullPromptChunks, prompt });
  const chunks = splitAgentPrompt(selected.join('\n\n'), PRINT_PROMPT_MAX_CHARS);
  if (!chunks.length) chunks.push(String(prompt ?? ''));

  let resumeId = conversationId;
  let parsed = null;
  for (let index = 0; index < chunks.length; index += 1) {
    const last = index === chunks.length - 1;
    const result = await runAgy({
      prompt: last ? finalPromptText(chunks[index], chunks.length) : primingPromptText(chunks[index], index + 1, chunks.length),
      model,
      // The instructions belong to the first run: a resumed conversation
      // already carries them.
      systemPrompt: index === 0 ? systemPrompt : null,
      conversationId: resumeId,
      effort,
      // The same workspace as the ACP path: the caller's folder when the
      // request named one, the gateway's otherwise.
      cwd,
      signal,
      timeoutMs: 600_000
    });

    parsed = agyStreamToChunks(result.lines);
    if (parsed.status === 'ERROR') break;
    if (!last) {
      const next = parsed.conversationId || resumeId;
      if (!next) {
        // Nothing to resume means the rest cannot be primed. The newest
        // piece is the one worth sending on its own.
        index = chunks.length - 2;
        resumeId = null;
        continue;
      }
      resumeId = next;
    }
  }

  // The request went out, so the rate guard measures its gap from here.
  if (typeof onSent === 'function') {
    try { onSent(); } catch { /* the send already happened */ }
  }

  return normalizeAgentResult({
    ok: parsed.status !== 'ERROR',
    status: parsed.status === 'ERROR' ? 502 : 200,
    ms: Date.now() - startedAt,
    text: parsed.text,
    // The agent's conversation id, so the next turn of this conversation can
    // resume it instead of paying for the start up again.
    conversationId: parsed.conversationId || null,
    toolCalls: parsed.toolCalls.map((call) => ({
      name: call.name,
      arguments: call.arguments,
      output: call.output
    })),
    usage: {
      prompt_tokens: parsed.usage?.input_tokens || 0,
      completion_tokens: parsed.usage?.output_tokens || 0,
      total_tokens: parsed.usage?.total_tokens || 0,
      cached_tokens: parsed.usage?.cache_read_tokens || 0,
      reasoning_tokens: parsed.usage?.thinking_tokens || 0
    },
    error: parsed.error || (parsed.errors?.length ? parsed.errors.join('; ') : null)
  });
}

/**
 * How much text one agent prompt may carry.
 *
 * Measured on the real CLI: agy keeps the first 192,001 characters of a
 * prompt and appends `<truncated N bytes>` - the head survives and the tail,
 * which holds the newest messages and the instruction, is lost. A long
 * conversation flattened into one prompt therefore answered from its oldest
 * part only. The cap here leaves a wide margin under the measured one.
 */
export const AGENT_PROMPT_MAX_CHARS = 150_000;

/**
 * How much text one print run may carry.
 *
 * The print transport puts the prompt on the command line, and Windows caps
 * a command line at about 32k characters - a 300k prompt failed with
 * `spawn ENAMETOOLONG`. This leaves room for the flags after it.
 */
export const PRINT_PROMPT_MAX_CHARS = 20_000;

/**
 * Split a prompt into pieces the agent can take, keeping their order.
 *
 * The split prefers paragraph boundaries, then line boundaries, and cuts a
 * single oversized paragraph only when it has to. Nothing is dropped.
 */
export function splitAgentPrompt(text, maxChars = AGENT_PROMPT_MAX_CHARS) {
  const value = String(text ?? '');
  if (!value) return [];
  const cap = Math.max(1, Math.floor(Number(maxChars) || AGENT_PROMPT_MAX_CHARS));
  if (value.length <= cap) return [value];

  const chunks = [];
  let rest = value;
  while (rest.length > cap) {
    let cut = rest.lastIndexOf('\n\n', cap);
    if (cut < cap / 2) cut = rest.lastIndexOf('\n', cap);
    if (cut < cap / 2) cut = cap;
    // Never split a surrogate pair.
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1] || '')) cut -= 1;
    chunks.push(rest.slice(0, cut).replace(/\s+$/, ''));
    rest = rest.slice(cut).replace(/^\s+/, '');
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * What a priming turn says: this is history, read it, do nothing with it.
 */
export function primingPromptText(chunk, index, total) {
  return `[Long conversation history, part ${index} of ${total}: read it and remember it. `
    + `Do not answer it and do not call any tool. Acknowledge only with: NOTED_PART_${index}]\n\n`
    + chunk;
}

/**
 * Wrap the final chunk after priming turns so the model knows history
 * priming has ended and does not imitate the priming acknowledgment.
 */
export function finalPromptText(chunk, total) {
  const value = String(chunk ?? '');
  if (!(Number(total) > 1)) return value;
  return `[End of history priming (${total} parts). Now respond to the actual request below in full — do NOT reply with NOTED_PART or OK.]\n\n`
    + value;
}

/**
 * Feed every chunk but the last to the session as a quiet turn.
 *
 * The last chunk is the real turn, sent by the caller with its streaming and
 * its tool-turn hooks. A refused priming turn is returned so the route can
 * treat it exactly like a refused answer.
 */
export async function primeSessionWithHistory(
  session,
  chunks,
  {
    signal = null,
    budgetMs = Number(process.env.NOVAGRAVITY_PRIME_BUDGET_MS) || 120_000,
    now = () => Date.now()
  } = {}
) {
  const list = Array.isArray(chunks) ? chunks : [];
  const startedAt = now();
  const budget = Number(budgetMs) > 0 ? Number(budgetMs) : Infinity;
  for (let index = 0; index < list.length - 1; index += 1) {
    // Priming streams nothing to the client. A long re-prime of a big history
    // can run for minutes, and 9router drops a combo stream whose first
    // content never arrives (STREAM_FIRST_CHUNK_TIMEOUT_MS). So once the
    // budget is spent the rest of the history is skipped and the real (last)
    // turn runs: partial context with an answer beats a timeout with none.
    // The oldest chunk (index 0) is always primed, so some context survives.
    if (index > 0 && now() - startedAt >= budget) break;
    const result = await session.prompt(primingPromptText(list[index], index + 1, list.length), { signal });
    if (result?.refused) return result;
  }
  return null;
}

/**
 * Which chunks this turn sends.
 *
 * A resumed session already holds the earlier turns, so the delta is enough.
 * A session that could not resume holds nothing, so the full prompt is sent
 * once - in chunks, because one prompt over the cap is truncated.
 */
export function promptChunksFor({ resumeFailed = false, promptChunks = null, fullPromptChunks = null, prompt = '', maxChars = AGENT_PROMPT_MAX_CHARS } = {}) {
  const delta = Array.isArray(promptChunks) && promptChunks.length
    ? promptChunks
    : splitAgentPrompt(prompt, maxChars);
  if (!resumeFailed) return delta;
  return Array.isArray(fullPromptChunks) && fullPromptChunks.length ? fullPromptChunks : delta;
}

/**
 * Whether an answer is only the model saying it waits for the caller.
 *
 * The MCP server answers a caller-owned tool with a marker; the model is then
 * supposed to end its turn so the route can hand the call to the caller. When
 * it instead answers with the marker - or says it is waiting - and no call
 * came back, the turn is a failure: the caller has nothing to run and the
 * model has nothing to say, and returning it as an answer leaves both stuck.
 */
export function looksLikeWaitingForCaller(text) {
  const value = String(text || '').trim();
  if (!value.trim()) return false;

  // A paragraph can quote the marker - or mention waiting - while it is a
  // real answer. Only a short reply that is the wait itself is the dead end:
  // failing a finished explanation after it was streamed cuts it off in the
  // client and makes the caller retry the same turn forever.
  if (value.length > 240) return false;

  // The marker itself, with nothing else, is the agent repeating the tool
  // result as its answer.
  const withoutMarker = value.split(PENDING_MARKER).join(' ').trim();
  if (value.includes(PENDING_MARKER)) {
    return !/[A-Za-z]/.test(withoutMarker);
  }

  return /await(?:ing)?\s+(?:its|the)\s+(?:answer|result|tool)/i.test(value)
    || /waiting\s+for\s+(?:the\s+)?(?:caller|tool)/i.test(value);
}

/**
 * The ACP transport: a session that streams and carries the caller's tools.
 */
async function runViaAcp({
  prompt,
  fullPrompt,
  promptChunks = null,
  fullPromptChunks = null,
  model,
  systemPrompt,
  tools,
  images,
  cwd,
  mcpServerUrl,
  conversationKey,
  agentConversationId,
  permissionHandler,
  effort,
  signal,
  onSent,
  onText,
  onReasoning
}) {
  const startedAt = Date.now();

  // The MCP server hands the caller's tools to the agent. It has to know
  // which tools this conversation declared, or the agent would see the list
  // of a different conversation.
  if (conversationKey) {
    setSessionTools(conversationKey, tools || []);
  }

  // The agent asks for permission before it uses a tool, and the CLI's
  // default is to ask ("request-review"). Nobody is there to answer, so an
  // unanswered request is a refusal - and a refused tool call comes back as
  // an answer saying the permission was denied.
  //
  // The tools that need no answer are the caller's own: the caller asked
  // for them, the gateway passes them to the agent, and the caller runs
  // them. Refusing those would break the tool call for no reason.
  //
  // Anything else - the agent's own tools, a tool on another server - is
  // refused. The gateway is not the one to grant that, and a tool the
  // caller did not ask for should not run because a request went unanswered.
  const decide = permissionHandler || allowCallerTools;

  // The agent process is the expensive part of a request: starting it costs
  // a couple of seconds. A conversation that is still alive keeps its
  // process, so the second turn of a tool call does not pay for the start.
  const poolKey = conversationKey || `one-shot:${Math.random().toString(36).slice(2)}`;

  let startedPid = null;
  let session;
  try {
    session = await agentPool.acquire(poolKey, {
      tools: tools || [],
      // The model is part of the session's identity: a session answers with
      // the model it was told to use, so one started for another model cannot
      // serve this request.
      model: toAgyModelName(model),
      hold: true,
      create: async () => {
        const transport = AcpProcessTransport.start({ cwd });
        const pid = transport?.process?.pid;
        if (Number.isInteger(pid)) {
          startedPid = pid;
          pendingPids.add(pid);
        }
        const created = new AcpSession({
          transport,
          timeoutMs: 600_000,
          permissionHandler: decide,
          // The tool itself is executed by the caller, so the session only has
          // to notice the call.
          executor: async () => null
        });
        created.close = () => transport.close();
        // A session that fails to start is never handed to the pool, so
        // nothing else would close its process: it has to be closed here, or
        // every failed start leaves an agent process behind.
        try {
          await created.start({
            cwd,
            mcpServers: mcpServerUrl
              ? [{ name: 'novagravity', type: 'http', url: mcpServerUrl, headers: [] }]
              : [],
            resumeConversationId: agentConversationId || null,
            // The session has to be told which model to answer with. Without it
            // the agent uses its own default, so a caller asking for one model
            // would be answered by another, and a caller asking for a model the
            // agent does not know would get a successful answer from the wrong
            // model instead of a failure.
            model: toAgyModelName(model),
            // With the caller's tools present, the agent is steered to them:
            // its own tools act on the gateway's folder, not the caller's.
            systemPromptAppend: (tools || []).length ? callerToolsSteering() : null
          });
        } catch (error) {
          try { created.close(); } catch {}
          throw error;
        }
        return created;
      }
    });
  } finally {
    if (Number.isInteger(startedPid)) pendingPids.delete(startedPid);
  }

  try {
    if (typeof onSent === 'function') {
      try { onSent(); } catch { /* the send already happened */ }
    }

    // The thinking level is what makes the model emit its reasoning at all.
    // The caller's effort is mapped to the agent's levels; a level the agent
    // does not offer, or a session that refuses the option, must not take
    // the turn down - the answer is still served at the default level.
    const thoughtLevel = thoughtLevelFor(effort);
    if (thoughtLevel) {
      try { await session.setThoughtLevel(thoughtLevel); } catch { /* the default level stays */ }
    }

    // A session that could not load the conversation has no memory of it.
    // The caller may have sent only the new messages; the whole prompt goes
    // once instead, and the next turn can use the delta again.
    //
    // agy truncates one prompt at 192,001 characters and keeps the head, so
    // even a full prompt cannot travel as one piece when it is long: the
    // history is sent as quiet priming turns and the newest chunk is the
    // real turn.
    const chunks = promptChunksFor({
      resumeFailed: session.resumeFailed,
      promptChunks,
      fullPromptChunks: fullPromptChunks || (fullPrompt ? splitAgentPrompt(fullPrompt) : null),
      prompt
    });
    session.resumeFailed = false;

    // The calls this turn asked for, filled when the turn closes. The turn
    // opens and closes inside the session's prompt queue, so a retry, a
    // cancellation or a concurrent request of the same conversation can
    // never read these calls as its own.
    let pending = [];
    const priming = await primeSessionWithHistory(session, chunks, { signal });
    let result;
    if (priming?.refused) {
      // A priming turn the account refused is the same refusal as a real
      // turn: the route moves to another account and asks again.
      result = priming;
    } else {
      const finalPrompt = chunks.length
        ? finalPromptText(chunks[chunks.length - 1], chunks.length)
        : String(prompt ?? '');
      result = await session.prompt(finalPrompt, {
        onText,
        onReasoning,
        images,
        signal,
        onTurnStart: conversationKey ? () => beginToolTurn(conversationKey) : null,
        onTurnEnd: (turn) => {
          pending = takeTurnToolCalls(turn);
          if (conversationKey) endToolTurn(conversationKey, turn);
        }
      });
    }

    // A quota refusal is the CLI saying "this account cannot serve". It is
    // reported as a failure, so the route moves to another account and
    // tries again instead of returning the refusal as the answer.
    // The turn's calls are discarded with it: the retry asks again.
    if (result.refused) {
      // The session was started under the account that refused and keeps
      // that credential, so it would refuse again after the move. Retiring
      // it makes the retry start a fresh process that reads the account the
      // daemon just moved to, while any queued holder finishes safely.
      agentPool.drop(poolKey, session);
      return normalizeAgentResult({
        ok: false,
        status: 429,
        ms: Date.now() - startedAt,
        text: result.text,
        conversationId: result.conversationId || null,
        toolCalls: [],
        usage: result.usage,
        finishReason: result.finishReason,
        error: result.text
      });
    }

    // The agent reports the caller's tools twice: once when it reads the
    // schema, once when it calls the tool. Only the call belongs in the
    // answer, and the agent's own tools do not belong there either.
    const callerToolNames = new Set((tools || []).map((tool) => tool?.function?.name).filter(Boolean));

    // A tool the agent asked for comes back to the caller, which runs it and
    // sends the answer back. The turn recorded the calls - all of them,
    // because one turn can call several tools.
    const toolCalls = pending.length
      ? pending.map((call) => ({ name: call.name, arguments: call.arguments, output: null }))
      : result.toolCalls
          .filter((call) => callerToolNames.has(call.name))
          .map((call) => ({
            name: call.name,
            arguments: call.arguments,
            output: null
          }));

    // An answer that only waits for the caller, with nothing for the caller
    // to run, is a dead end. It is reported as a failure - the client shows
    // an error it can retry - instead of an answer that never arrives.
    if (!toolCalls.length && callerToolNames.size && looksLikeWaitingForCaller(result.text)) {
      return normalizeAgentResult({
        ok: false,
        status: 502,
        ms: Date.now() - startedAt,
        text: result.text,
        conversationId: result.conversationId || null,
        toolCalls: [],
        usage: result.usage,
        finishReason: result.finishReason,
        error: `The agent stopped without returning a tool call: ${result.text.slice(0, 200)}`
      });
    }

    return normalizeAgentResult({
      ok: true,
      status: 200,
      ms: Date.now() - startedAt,
      text: result.text,
      conversationId: result.conversationId || null,
      toolCalls,
      usage: result.usage,
      finishReason: toolCalls.length ? 'tool_calls' : result.finishReason
    });
  } catch (error) {
    // A session that failed is retired so the next request for this
    // conversation gets a fresh one without killing another holder mid-turn.
    agentPool.drop(poolKey, session);
    throw error;
  } finally {
    agentPool.release(session);
  }
}

/**
 * Run a request through the agent.
 *
 * The transport is picked by what the request carries: the caller's own
 * functions need the ACP path, everything else takes the print path.
 */
export async function agentRequest(options = {}) {
  const request = buildAgentRequest(options);
  const mode = selectTransport(request, options);

  if (mode === 'acp') {
    return runViaAcp({ ...request, ...options, mode });
  }
  // The print path resumes the conversation the last turn of this
  // conversation started, so the agent does not start from nothing.
  return runViaPrint({
    ...request,
    ...options,
    mode,
    conversationId: options.agentConversationId || request.conversationId || null
  });
}