let refreshHandler = null;

export function configureQuotaRefresh(handler) {
  refreshHandler = typeof handler === 'function' ? handler : null;
}

export function quotaAutoRefreshActive() {
  return refreshHandler !== null;
}

export async function refreshQuotaForActiveAccount() {
  if (!refreshHandler) return null;
  return refreshHandler();
}
