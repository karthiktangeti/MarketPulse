import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTrackingClient, trackingStorageKeys } from './trackingClient.js';

const cookieConfig = Object.freeze({ enabled: true, mode: 'cookie', siteKey: 'public-demo-site-key-1234', formId: 'demo-contact', assetId: 'demo-brochure' });
const localConfig = Object.freeze({ ...cookieConfig, mode: 'localStorage' });

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => values.set(key, String(value))),
    removeItem: vi.fn((key) => values.delete(key)),
    values,
  };
}

function makeApi({ mode = 'cookie', events = async (body) => ({ data: { success: true, data: { results: body.events.map(() => ({ status: 'accepted' })) } } }), deletes = async () => ({ data: { success: true, data: { cleared: true } } }) } = {}) {
  let sessionNumber = 0;
  const api = {
    post: vi.fn(async (path, body, options) => {
      if (path === '/tracking/events') return events(body, options);
      sessionNumber += 1;
      return { data: { success: true, data: {
        csrfToken: `session-csrf-${sessionNumber}`,
        sessionExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        visitorExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
        ...(mode === 'cookie' ? { renewalCsrfToken: `renewal-csrf-${sessionNumber}` } : { visitorToken: `visitor-token-${sessionNumber}` }),
      } } };
    }),
    delete: vi.fn(deletes),
  };
  return api;
}

function buildClient({ config = cookieConfig, storage = memoryStorage(), api = makeApi({ mode: config.mode }), uuids, now = () => Date.now() } = {}) {
  let sequence = 0;
  const timers = [];
  const client = createTrackingClient({
    config,
    api,
    storage,
    now,
    randomUUID: () => uuids?.[sequence] || `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
    wait: async () => {},
    setTimer: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimer: vi.fn(),
  });
  return { client, storage, api, timers };
}

async function until(predicate) {
  for (let index = 0; index < 30; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Condition was not reached');
}

afterEach(() => vi.restoreAllMocks());

describe('demo tracking consent and transport', () => {
  it('does not bootstrap or submit events before affirmative consent', async () => {
    const { client, api } = buildClient();
    await client.start('/demo');
    await client.trackPage('/demo/product');
    await client.record('brochure_download', '/demo');
    expect(api.post).not.toHaveBeenCalled();
    expect(client.getSnapshot().consent).toBe('undecided');
  });

  it('declining without prior consent makes no session or event request', async () => {
    const { client, storage, api } = buildClient();
    await client.decline();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
    expect(storage.getItem(trackingStorageKeys.consent)).toBe('declined');
  });

  it('acceptance bootstraps cookie mode and never reads or stores the HttpOnly visitor token', async () => {
    const { client, storage, api } = buildClient();
    expect(await client.accept('/demo')).toBe(true);
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    const [sessionPath, sessionBody, sessionOptions] = api.post.mock.calls.find(([path]) => path === '/tracking/session');
    expect(sessionPath).toBe('/tracking/session');
    expect(sessionBody).toEqual({ siteKey: cookieConfig.siteKey });
    expect(sessionOptions.skipAuthentication).toBe(true);
    expect(api.post.mock.calls.find(([path]) => path === '/tracking/events')[1]).toEqual({
      events: [expect.objectContaining({ eventType: 'homepage_visit', page: '/demo' })],
    });
    expect(storage.getItem(trackingStorageKeys.visitorToken)).toBeNull();
    expect(JSON.parse(storage.getItem(trackingStorageKeys.renewalCsrf)).token).toBe('renewal-csrf-1');
  });

  it('requires consent before authenticated Contact bootstrap and sends only the Contact ID to the backend resolver', async () => {
    const { client, api } = buildClient();
    await client.prepareContactDemo('contact-1');
    await client.start('/demo', 'contact-1');
    expect(api.post).not.toHaveBeenCalled();
    expect(client.getSnapshot().consent).toBe('undecided');

    expect(await client.accept('/demo', 'contact-1')).toBe(true);
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    const [path, body, options] = api.post.mock.calls.find(([requestPath]) => requestPath === '/tracking/demo-session');
    expect(path).toBe('/tracking/demo-session');
    expect(body).toEqual({ siteKey: cookieConfig.siteKey, contactId: 'contact-1' });
    expect(options.skipAuthentication).toBeUndefined();
    const eventCall = api.post.mock.calls.find(([requestPath]) => requestPath === '/tracking/events');
    expect(eventCall[1].events[0]).not.toHaveProperty('contactId');
    expect(eventCall[1].events[0]).not.toHaveProperty('email');
    expect(eventCall[1].events[0]).not.toHaveProperty('companyId');
  });

  it('withdrawal calls the server, clears client tracking state, stops events, and permits a fresh later acceptance', async () => {
    const { client, storage, api } = buildClient();
    await client.accept('/demo');
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    const eventCallsBefore = api.post.mock.calls.filter(([path]) => path === '/tracking/events').length;

    expect(await client.withdraw()).toBe(true);
    const [path, options] = api.delete.mock.calls[0];
    expect(path).toBe('/tracking/session');
    expect(options.headers['X-Tracking-CSRF']).toBe('session-csrf-1');
    expect(storage.getItem(trackingStorageKeys.consent)).toBe('declined');
    expect(storage.getItem(trackingStorageKeys.renewalCsrf)).toBeNull();
    expect(await client.record('homepage_visit', '/demo')).toBe(false);
    expect(api.post.mock.calls.filter(([requestPath]) => requestPath === '/tracking/events')).toHaveLength(eventCallsBefore);

    expect(await client.accept('/demo')).toBe(true);
    expect(api.post.mock.calls.filter(([requestPath]) => requestPath === '/tracking/session')).toHaveLength(2);
  });

  it('uses local-storage transport only when explicitly configured and clears its visitor token on withdrawal', async () => {
    const { client, storage, api } = buildClient({ config: localConfig, api: makeApi({ mode: 'localStorage' }) });
    await client.accept('/demo');
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    const sessionCall = api.post.mock.calls.find(([path]) => path === '/tracking/session');
    expect(sessionCall[1]).toEqual({ siteKey: localConfig.siteKey });
    const eventCall = api.post.mock.calls.find(([path]) => path === '/tracking/events');
    expect(eventCall[1].visitorToken).toBe('visitor-token-1');
    expect(eventCall[2].headers['X-Tracking-CSRF']).toBe('session-csrf-1');
    expect(storage.getItem(trackingStorageKeys.visitorToken)).toBe('visitor-token-1');
    await client.withdraw();
    expect(api.delete.mock.calls[0][1].data).toEqual({ visitorToken: 'visitor-token-1' });
    expect(storage.getItem(trackingStorageKeys.visitorToken)).toBeNull();
  });

  it('sends the separate renewal CSRF in cookie mode and adopts only the returned session', async () => {
    const storage = memoryStorage({
      [trackingStorageKeys.consent]: 'accepted',
      [trackingStorageKeys.renewalCsrf]: JSON.stringify({ token: 'prior-renewal-csrf', expiresAt: Date.now() + 60_000 }),
    });
    const { client, api } = buildClient({ storage });
    await client.start('/demo/product');
    const [, , options] = api.post.mock.calls.find(([path]) => path === '/tracking/session');
    expect(options.headers['X-Tracking-CSRF']).toBe('prior-renewal-csrf');
    expect(api.post.mock.calls.find(([path]) => path === '/tracking/events')[1].events[0].eventType).toBe('repeated_visit');
  });

  it('renews an expired session with the renewal CSRF token without extending visitor expiry', async () => {
    let now = Date.now();
    let sessionNumber = 0;
    const originalVisitorExpiry = new Date(now + 24 * 60 * 60_000).toISOString();
    const api = {
      post: vi.fn(async (path, body, options) => {
        if (path === '/tracking/events') {
          return { data: { success: true, data: { results: body.events.map(() => ({ status: 'accepted' })) } } };
        }
        sessionNumber += 1;
        return { data: { success: true, data: {
          csrfToken: `session-csrf-${sessionNumber}`,
          renewalCsrfToken: `renewal-csrf-${sessionNumber}`,
          sessionExpiresAt: new Date(now + 30 * 60_000).toISOString(),
          visitorExpiresAt: originalVisitorExpiry,
        } } };
      }),
      delete: vi.fn(async () => ({ data: { success: true, data: { cleared: true } } })),
    };
    const { client, storage } = buildClient({ api, now: () => now });
    await client.accept('/demo');
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    now += 31 * 60_000;
    await client.trackPage('/demo/product');
    await until(() => api.post.mock.calls.filter(([path]) => path === '/tracking/session').length === 2);
    await until(() => api.post.mock.calls.filter(([path]) => path === '/tracking/events').length >= 2);
    const renewCall = api.post.mock.calls.filter(([path]) => path === '/tracking/session')[1];
    expect(renewCall[2].headers['X-Tracking-CSRF']).toBe('renewal-csrf-1');
    expect(renewCall[1]).toEqual({ siteKey: cookieConfig.siteKey });
    expect(api.post.mock.calls.filter(([path]) => path === '/tracking/events').at(-1)[2].headers['X-Tracking-CSRF']).toBe('session-csrf-2');
    expect(JSON.parse(storage.getItem(trackingStorageKeys.renewalCsrf)).expiresAt).toBe(Date.parse(originalVisitorExpiry));
  });

  it('tracks all six approved events with configured IDs and no form values or client identity fields', async () => {
    const { client, api } = buildClient({ config: localConfig, api: makeApi({ mode: 'localStorage' }) });
    await client.accept('/demo');
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    await client.trackPage('/demo/product');
    await client.trackPage('/demo/pricing');
    await client.record('brochure_download', '/demo', { assetId: localConfig.assetId });
    await client.record('contact_form_submission', '/demo', { formId: localConfig.formId });
    await client.record('repeated_visit', '/demo');
    await until(() => api.post.mock.calls.filter(([path]) => path === '/tracking/events')
      .flatMap(([, body]) => body.events).length >= 6);
    const requests = api.post.mock.calls.filter(([path]) => path === '/tracking/events');
    const sentEvents = requests.flatMap(([, body]) => body.events);
    expect(sentEvents.map(({ eventType }) => eventType)).toEqual([
      'homepage_visit', 'product_page_visit', 'pricing_page_visit', 'brochure_download', 'contact_form_submission', 'repeated_visit',
    ]);
    expect(sentEvents[3].metadata).toEqual({ assetId: 'demo-brochure' });
    expect(sentEvents[4].metadata).toEqual({ formId: 'demo-contact' });
    expect(sentEvents[4]).not.toHaveProperty('email');
    expect(sentEvents[4]).not.toHaveProperty('name');
    expect(sentEvents[4]).not.toHaveProperty('visitorId');
    expect(new Set(sentEvents.map(({ eventId }) => eventId)).size).toBe(6);
  });

  it('deduplicates repeated route-effect execution and retries transient event failures with the same event ID', async () => {
    let eventAttempts = 0;
    const api = makeApi({ events: async (body) => {
      eventAttempts += 1;
      if (eventAttempts === 1) throw Object.assign(new Error('temporary network issue'), { status: null });
      return { data: { success: true, data: { results: body.events.map(() => ({ status: 'accepted' })) } } };
    } });
    const { client } = buildClient({ api });
    await client.accept('/demo/product');
    await client.start('/demo/product');
    await until(() => eventAttempts >= 2);
    const eventCalls = api.post.mock.calls.filter(([path]) => path === '/tracking/events');
    expect(eventCalls).toHaveLength(2);
    expect(eventCalls[0][1].events[0].eventId).toBe(eventCalls[1][1].events[0].eventId);
    expect(eventCalls[0][1].events[0]).toEqual(eventCalls[1][1].events[0]);
  });

  it('does not retry rejected validation requests', async () => {
    const api = makeApi({ events: async () => { throw Object.assign(new Error('invalid payload'), { status: 400 }); } });
    const { client } = buildClient({ api });
    await client.accept('/demo');
    await until(() => api.post.mock.calls.some(([path]) => path === '/tracking/events'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.post.mock.calls.filter(([path]) => path === '/tracking/events')).toHaveLength(1);
  });

  it('bounds transient retries and does not revive a dropped event on later activity', async () => {
    let requestCount = 0;
    const api = makeApi({ events: async (body) => {
      requestCount += 1;
      if (requestCount <= 3) throw Object.assign(new Error('temporarily unavailable'), { status: 503 });
      return { data: { success: true, data: { results: body.events.map(() => ({ status: 'accepted' })) } } };
    } });
    const { client } = buildClient({ api });
    await client.accept('/demo');
    await until(() => api.post.mock.calls.filter(([path]) => path === '/tracking/events').length === 3);
    const firstIds = api.post.mock.calls.filter(([path]) => path === '/tracking/events').map(([, body]) => body.events[0].eventId);
    expect(new Set(firstIds).size).toBe(1);
    await client.record('brochure_download', '/demo', { assetId: cookieConfig.assetId });
    await until(() => api.post.mock.calls.filter(([path]) => path === '/tracking/events').length === 4);
    const laterIds = api.post.mock.calls.filter(([path]) => path === '/tracking/events').map(([, body]) => body.events[0].eventId);
    expect(laterIds.at(-1)).not.toBe(firstIds[0]);
  });
});
