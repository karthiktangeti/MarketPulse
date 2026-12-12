import { apiClient } from '../../services/apiClient.js';
import { trackingConfig } from './trackingConfig.js';

const CONSENT_KEY = 'marketpulse.demo.tracking-consent';
const VISITOR_TOKEN_KEY = 'marketpulse.demo.visitor-token';
const RENEWAL_CSRF_KEY = 'marketpulse.demo.renewal-csrf';
const MAX_QUEUE = 100;
const MAX_BATCH = 20;
const MAX_RETRIES = 2;

function readStorage(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}
function writeStorage(storage, key, value) {
  try { if (storage) storage.setItem(key, value); } catch { /* Tracking remains optional when storage is blocked. */ }
}
function removeStorage(storage, key) {
  try { storage?.removeItem(key); } catch { /* Tracking remains optional when storage is blocked. */ }
}
function responseData(response) {
  const envelope = response?.data;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') return null;
  return envelope.data;
}
function pageEvent(path) {
  if (path === '/demo' || path === '/demo/') return 'homepage_visit';
  if (path === '/demo/product') return 'product_page_visit';
  if (path === '/demo/pricing') return 'pricing_page_visit';
  return null;
}
function transient(error) {
  return error?.status == null || error.status === 429 || error.status >= 500;
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function defaultStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function createTrackingClient({
  config = trackingConfig,
  api = apiClient,
  storage = defaultStorage(),
  now = () => Date.now(),
  randomUUID = () => globalThis.crypto?.randomUUID?.(),
  wait = sleep,
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = (timer) => globalThis.clearTimeout(timer),
} = {}) {
  const listeners = new Set();
  const queue = [];
  const initialConsent = readStorage(storage, CONSENT_KEY) === 'accepted' ? 'accepted' : 'undecided';
  let initiallyConsented = initialConsent === 'accepted';
  let consentValue = initialConsent;
  let state = {
    consent: initialConsent,
    status: config.enabled ? 'idle' : 'disabled',
    error: null,
  };
  let session = null;
  let bootstrapPromise = null;
  let flushPromise = null;
  let sessionTimer = null;
  let generation = 0;
  let lastPage = null;
  let repeatedRecorded = false;
  let started = false;
  let activeOnDemoSite = false;
  let routeGeneration = 0;
  let selectedContactId = null;
  let activeSessionContactId = null;

  function publish(patch) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  }
  function getConsent() { return consentValue === 'accepted'; }
  function localVisitorToken() { return readStorage(storage, VISITOR_TOKEN_KEY); }
  function renewalCsrfToken() {
    try {
      const stored = JSON.parse(readStorage(storage, RENEWAL_CSRF_KEY) || 'null');
      return stored?.expiresAt > now() ? stored.token : null;
    } catch { return null; }
  }
  function clearSessionTimer() {
    if (sessionTimer !== null) clearTimer(sessionTimer);
    sessionTimer = null;
  }
  function storeRenewalCsrf(data) {
    if (typeof data.renewalCsrfToken === 'string') {
      writeStorage(storage, RENEWAL_CSRF_KEY, JSON.stringify({ token: data.renewalCsrfToken, expiresAt: Date.parse(data.visitorExpiresAt) }));
    }
  }
  function adoptSession(data, requestGeneration, allowDeclined = false) {
    if (generation !== requestGeneration || (!allowDeclined && !getConsent())) return false;
    if (typeof data.csrfToken !== 'string'
      || !Number.isFinite(Date.parse(data.sessionExpiresAt))
      || !Number.isFinite(Date.parse(data.visitorExpiresAt))) return false;
    if (config.mode === 'cookie') {
      if (typeof data.visitorToken === 'string' || typeof data.renewalCsrfToken !== 'string') return false;
      storeRenewalCsrf(data);
      session = { csrfToken: data.csrfToken, sessionExpiresAt: Date.parse(data.sessionExpiresAt), visitorExpiresAt: Date.parse(data.visitorExpiresAt) };
    } else {
      if (typeof data.visitorToken !== 'string' || typeof data.renewalCsrfToken === 'string') return false;
      writeStorage(storage, VISITOR_TOKEN_KEY, data.visitorToken);
      session = { visitorToken: data.visitorToken, csrfToken: data.csrfToken, sessionExpiresAt: Date.parse(data.sessionExpiresAt), visitorExpiresAt: Date.parse(data.visitorExpiresAt) };
    }
    clearSessionTimer();
    const delay = Math.max(0, session.sessionExpiresAt - now() - 15_000);
    sessionTimer = setTimer(() => {
      if (activeOnDemoSite && getConsent()) void bootstrapSession().catch(() => publish({ status: 'error', error: 'Tracking is temporarily unavailable.' }));
    }, delay);
    publish({ status: 'ready', error: null });
    return true;
  }

  async function bootstrapRequest(requestGeneration = generation, { allowDeclined = false, contactId = null } = {}) {
    const headers = {};
    const body = { siteKey: config.siteKey };
    if (contactId) {
      body.contactId = contactId;
    } else if (config.mode === 'cookie') {
      const csrf = renewalCsrfToken();
      if (csrf) headers['X-Tracking-CSRF'] = csrf;
    } else {
      const token = localVisitorToken();
      if (token) body.visitorToken = token;
    }
    const response = await api.post(contactId ? '/tracking/demo-session' : '/tracking/session', body, {
      headers,
      ...(contactId ? {} : { skipAuthentication: true }),
    });
    const data = responseData(response);
    if (!data || !adoptSession(data, requestGeneration, allowDeclined)) {
      throw Object.assign(new Error('Tracking session response was invalid.'), { code: 'INVALID_TRACKING_RESPONSE' });
    }
    if (contactId) activeSessionContactId = contactId;
    return session;
  }

  function bootstrapSession(contactId = null) {
    if (!config.enabled || !getConsent()) return Promise.reject(Object.assign(new Error('Tracking consent is required.'), { code: 'CONSENT_REQUIRED' }));
    if (contactId) selectedContactId = contactId;
    if (session && session.sessionExpiresAt > now() + 15_000
      && (!contactId || activeSessionContactId === contactId)) return Promise.resolve(session);
    if (bootstrapPromise?.generation === generation) return bootstrapPromise.promise;
    const requestGeneration = generation;
    publish({ status: 'loading', error: null });
    const promise = bootstrapRequest(requestGeneration, { contactId })
      .then((current) => {
        if (generation !== requestGeneration || !getConsent()) return null;
        return current;
      })
      .catch((error) => {
        if (generation === requestGeneration) publish({ status: 'error', error: 'Tracking is temporarily unavailable.' });
        throw error;
      })
      .finally(() => { if (bootstrapPromise?.generation === requestGeneration) bootstrapPromise = null; });
    bootstrapPromise = { generation: requestGeneration, promise };
    return promise;
  }

  function makeEvent(eventType, page, metadata) {
    const eventId = randomUUID();
    if (typeof eventId !== 'string') return null;
    return { eventId, eventType, page: page || '/demo', ...(metadata ? { metadata } : {}), attempts: 0 };
  }

  async function sendBatch(batch, allowRenew = true) {
    await bootstrapSession();
    const requestBody = { events: batch.map(({ attempts, ...event }) => event) };
    if (config.mode === 'localStorage') requestBody.visitorToken = session.visitorToken;
    try {
      const response = await api.post('/tracking/events', requestBody, {
        headers: { 'X-Tracking-CSRF': session.csrfToken },
        skipAuthentication: true,
      });
      const data = responseData(response);
      if (!Array.isArray(data?.results) || data.results.length !== batch.length) {
        throw Object.assign(new Error('Tracking response was invalid.'), { status: 400, code: 'INVALID_TRACKING_RESPONSE' });
      }
      return data.results;
    } catch (error) {
      if (error?.status === 401 && allowRenew && getConsent()) {
        session = null;
        await bootstrapSession();
        return sendBatch(batch, false);
      }
      throw error;
    }
  }

  async function flush() {
    if (flushPromise) return flushPromise;
    if (!config.enabled || !activeOnDemoSite || !getConsent() || queue.length === 0) return false;
    flushPromise = (async () => {
      while (queue.length && activeOnDemoSite && getConsent()) {
        const batch = queue.slice(0, MAX_BATCH);
        let completed = false;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
          try {
            const results = await sendBatch(batch);
            for (let index = batch.length - 1; index >= 0; index -= 1) {
              const result = results[index];
              if (['accepted', 'duplicate', 'conflict'].includes(result?.status)) {
                const queueIndex = queue.findIndex((item) => item.eventId === batch[index].eventId);
                if (queueIndex >= 0) queue.splice(queueIndex, 1);
              } else if (result?.status === 'failed') {
                batch[index].attempts += 1;
                if (batch[index].attempts > MAX_RETRIES) {
                  const queueIndex = queue.findIndex((item) => item.eventId === batch[index].eventId);
                  if (queueIndex >= 0) queue.splice(queueIndex, 1);
                }
              } else {
                const queueIndex = queue.findIndex((item) => item.eventId === batch[index].eventId);
                if (queueIndex >= 0) queue.splice(queueIndex, 1);
                publish({ status: 'error', error: 'Tracking is temporarily unavailable.' });
              }
            }
            if (batch.every((item) => !queue.some((pending) => pending.eventId === item.eventId))) {
              completed = true;
              break;
            }
            if (attempt < MAX_RETRIES) await wait(100 * (2 ** attempt));
          } catch (error) {
            if (!transient(error) || attempt === MAX_RETRIES || !activeOnDemoSite || !getConsent()) {
              if (!transient(error) || attempt === MAX_RETRIES) {
                for (const item of batch) {
                  const index = queue.findIndex((queued) => queued.eventId === item.eventId);
                  if (index >= 0) queue.splice(index, 1);
                }
              }
              publish({ status: 'error', error: 'Tracking is temporarily unavailable.' });
              break;
            }
            await wait(100 * (2 ** attempt));
          }
        }
        if (!completed) break;
      }
      return queue.length === 0;
    })().finally(() => { flushPromise = null; });
    return flushPromise;
  }

  function record(eventType, page, metadata) {
    if (!config.enabled || !activeOnDemoSite || !getConsent()) return Promise.resolve(false);
    if (queue.length >= MAX_QUEUE) return Promise.resolve(false);
    const event = makeEvent(eventType, page, metadata);
    if (!event) return Promise.resolve(false);
    queue.push(event);
    void flush();
    return Promise.resolve(true);
  }

  async function trackPage(path) {
    if (!getConsent() || !config.enabled || path === lastPage) return false;
    const type = pageEvent(path);
    if (!type) return false;
    lastPage = path;
    return record(type, path);
  }

  async function start(path, contactId = selectedContactId) {
    if (contactId) selectedContactId = contactId;
    started = true;
    activeOnDemoSite = true;
    const currentRouteGeneration = ++routeGeneration;
    if (!config.enabled) {
      publish({ status: 'disabled', error: config.invalid ? 'Tracking configuration is invalid.' : null });
      return false;
    }
    if (!getConsent()) {
      publish({ consent: state.consent, status: 'needs-consent', error: null });
      return false;
    }
    try {
      await bootstrapSession(contactId);
      if (!activeOnDemoSite || routeGeneration !== currentRouteGeneration) return false;
      if (initiallyConsented && !repeatedRecorded) {
        repeatedRecorded = true;
        await record('repeated_visit', path);
      }
      await trackPage(path);
      return true;
    } catch { return false; }
  }

  async function accept(path, contactId = selectedContactId) {
    if (!config.enabled) return false;
    if (contactId) selectedContactId = contactId;
    activeOnDemoSite = true;
    consentValue = 'accepted';
    writeStorage(storage, CONSENT_KEY, 'accepted');
    generation += 1;
    session = null;
    activeSessionContactId = null;
    lastPage = null;
    const currentRouteGeneration = routeGeneration;
    publish({ consent: 'accepted', status: 'loading', error: null });
    try {
      await bootstrapSession(contactId);
      if (!activeOnDemoSite || routeGeneration !== currentRouteGeneration) return false;
      await trackPage(path);
      return true;
    } catch { return false; }
  }

  function decline() {
    if (getConsent()) return withdraw();
    generation += 1;
    clearSessionTimer();
    queue.length = 0;
    session = null;
    activeSessionContactId = null;
    consentValue = 'declined';
    writeStorage(storage, CONSENT_KEY, 'declined');
    removeStorage(storage, VISITOR_TOKEN_KEY);
    removeStorage(storage, RENEWAL_CSRF_KEY);
    publish({ consent: 'declined', status: 'needs-consent', error: null });
    return Promise.resolve(true);
  }

  async function withdraw() {
    if (!config.enabled) return false;
    generation += 1;
    clearSessionTimer();
    queue.length = 0;
    consentValue = 'declined';
    writeStorage(storage, CONSENT_KEY, 'declined');
    publish({ consent: 'declined', status: 'needs-consent', error: null });
    let currentSession = session;
    session = null;
    activeSessionContactId = null;
    if (!currentSession) {
      try {
        // A cookie-mode server session needs its readable renewal proof to issue a fresh session CSRF proof for DELETE.
        const csrf = renewalCsrfToken();
        if (csrf || config.mode === 'localStorage') currentSession = await bootstrapRequest(generation, { allowDeclined: true });
      } catch { /* Still issue the withdrawal request below using any available proof. */ }
    }
    try {
      const visitorToken = config.mode === 'localStorage' ? currentSession?.visitorToken || localVisitorToken() : null;
      const csrfToken = currentSession?.csrfToken;
      const response = await api.delete('/tracking/session', {
        data: config.mode === 'localStorage' ? { visitorToken } : {},
        headers: csrfToken ? { 'X-Tracking-CSRF': csrfToken } : {},
        skipAuthentication: true,
      });
      const data = responseData(response);
      if (data?.cleared !== true) throw new Error('Tracking withdrawal response was invalid.');
      removeStorage(storage, VISITOR_TOKEN_KEY);
      removeStorage(storage, RENEWAL_CSRF_KEY);
      return true;
    } catch {
      // Keep only the renewal proof needed to retry server-side cookie withdrawal; tracking remains disabled.
      return false;
    } finally {
      session = null;
      removeStorage(storage, VISITOR_TOKEN_KEY);
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function stop() {
    activeOnDemoSite = false;
    routeGeneration += 1;
    clearSessionTimer();
  }

  async function prepareContactDemo(contactId) {
    if (getConsent()) await withdraw();
    generation += 1;
    clearSessionTimer();
    queue.length = 0;
    session = null;
    activeSessionContactId = null;
    activeOnDemoSite = false;
    selectedContactId = contactId;
    lastPage = null;
    repeatedRecorded = false;
    initiallyConsented = false;
    consentValue = 'undecided';
    removeStorage(storage, CONSENT_KEY);
    removeStorage(storage, VISITOR_TOKEN_KEY);
    removeStorage(storage, RENEWAL_CSRF_KEY);
    publish({ consent: 'undecided', status: config.enabled ? 'needs-consent' : 'disabled', error: null });
    return true;
  }

  return Object.freeze({
    accept,
    decline,
    withdraw,
    prepareContactDemo,
    start,
    stop,
    trackPage,
    record,
    flush,
    subscribe,
    getSnapshot: () => state,
    isStarted: () => started,
  });
}

export const trackingClient = createTrackingClient();
export const trackingStorageKeys = Object.freeze({ consent: CONSENT_KEY, visitorToken: VISITOR_TOKEN_KEY, renewalCsrf: RENEWAL_CSRF_KEY });
