export function normalizeApiError(error) {
  const status = error.response?.status ?? null;
  const payload = error.response?.data?.error;
  return {
    status,
    code: payload?.code || (status ? 'REQUEST_FAILED' : 'NETWORK_ERROR'),
    message: payload?.message || (status ? 'The request could not be completed.' : 'Unable to reach the server. Check your connection and try again.'),
  };
}
