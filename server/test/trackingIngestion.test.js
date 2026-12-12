import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createTrackingIdentity, issueVisitorToken, verifyVisitorToken } from '../src/utils/trackingTokens.js';
import { issueAccessToken } from '../src/utils/accessToken.js';

const siteId = 'phase8-demo';
const siteKey = 'phase8-public-site-key-123456';
const secret = 'phase8-tracking-test-secret-with-at-least-32-characters';
const companyId = '507f1f77bcf86cd799439011';
const formId = 'demo-contact';
const origin = 'https://demo.marketpulse.test';
const silentLogger = { info() {}, warn() {}, error() {} };

function configFor(mode = 'cookie') {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    CLIENT_URL: 'http://localhost:5173',
    JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
    TRACKING_ENABLED: 'true',
    TRACKING_TOKEN_MODE: mode,
    TRACKING_SITE_ID: siteId,
    TRACKING_SITE_KEY: siteKey,
    TRACKING_COMPANY_ID: companyId,
    TRACKING_FORM_ID: formId,
    TRACKING_SECRET: secret,
    TRACKING_ORIGINS: origin,
  });
}

function fakePersistence({ indexState = 'available', companyArchived = false, companyMissing = false, failOnceFor = [], companyId: targetCompanyId = companyId } = {}) {
  const records = new Map();
  const failures = new Set(failOnceFor);
  let scoreRefreshes = 0;
  const company = { _id: targetCompanyId, isArchived: companyArchived, intentScore: 0, intentClassification: 'Low' };
  const ActivityModel = {
    async create(input, { session } = {}) {
      const documents = Array.isArray(input) ? input : [input];
      for (const document of documents) {
        if (failures.delete(document.eventId)) throw new Error('simulated transient write failure');
        if (records.has(document.eventId) || session?.pendingActivity?.has(document.eventId)) {
          const duplicate = new Error('duplicate key');
          duplicate.code = 11000;
          duplicate.keyPattern = { eventId: 1 };
          throw duplicate;
        }
        if (session) session.pendingActivity.set(document.eventId, structuredClone(document));
        else records.set(document.eventId, structuredClone(document));
      }
      return documents;
    },
    aggregate() {
      scoreRefreshes += 1;
      let session;
      return {
        session(value) { session = value; return this; },
        async exec() {
          const rows = [...records.values(), ...(session ? [...session.pendingActivity.values()] : [])]
            .filter((row) => row.companyId === targetCompanyId);
          const weights = { homepage_visit: 5, product_page_visit: 10, pricing_page_visit: 20, brochure_download: 15, contact_form_submission: 30, repeated_visit: 10 };
          return rows.length ? [{ total: rows.reduce((sum, row) => sum + weights[row.eventType], 0) }] : [];
        },
      };
    },
    findOne({ eventId }) {
      return {
        select() { return this; },
        async lean() {
          const found = records.get(eventId);
          return found ? { metadata: structuredClone(found.metadata) } : null;
        },
      };
    },
  };
  const CompanyModel = {
    findById(id) {
      return {
        select() { return this; },
      async lean() { return id === targetCompanyId && !companyMissing ? { ...company } : null; },
      };
    },
    async updateOne(_filter, update, { session } = {}) {
      const values = update.$set;
      if (session) session.pendingCompany = values;
      else Object.assign(company, values);
      return { matchedCount: 1 };
    },
  };
  const startSession = async () => {
    const session = {
      pendingActivity: new Map(),
      pendingCompany: null,
      async withTransaction(callback) {
        await callback();
        for (const [id, row] of session.pendingActivity) records.set(id, row);
        if (session.pendingCompany) Object.assign(company, session.pendingCompany);
      },
      async endSession() {},
    };
    return session;
  };
  const trackingIndexVerifier = { ensureFresh: async () => ({ state: indexState }) };
  return { records, company, ActivityModel, CompanyModel, startSession, trackingIndexVerifier, get scoreRefreshes() { return scoreRefreshes; } };
}

async function withServer(app, callback) {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

function makeApp(config, persistence, overrides = {}) {
  const { authDependencies = {}, ...trackingOverrides } = overrides;
  return createApp({
    config,
    logger: silentLogger,
    trackingIndexVerifier: persistence.trackingIndexVerifier,
    authDependencies,
    trackingDependencies: {
      ActivityModel: persistence.ActivityModel,
      CompanyModel: persistence.CompanyModel,
      startSession: persistence.startSession,
      ...trackingOverrides,
    },
  });
}

async function cookieSession(baseUrl, now = Date.now()) {
  const response = await fetch(`${baseUrl}/api/v1/tracking/session`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ siteKey }),
  });
  assert.equal(response.status, 201);
  const data = (await response.json()).data;
  const cookie = response.headers.get('set-cookie').match(/__Host-mp_tracking=([^;]*)/)[1];
  return { cookie, data, identity: verifyVisitorToken(cookie, { secret, siteId, now }) };
}

test('authenticated demo bootstrap resolves the existing Contact Company server-side and signs that association', async () => {
  const selectedCompanyId = '507f1f77bcf86cd799439012';
  const selectedContactId = '507f1f77bcf86cd799439013';
  const userId = '507f1f77bcf86cd799439014';
  const persistence = fakePersistence({ companyId: selectedCompanyId });
  let currentRole = 'Admin';
  let resolutionCalls = 0;
  const authDependencies = {
    UserModel: { findById: async (id) => id === userId ? { _id: userId, isActive: true, role: currentRole } : null },
  };
  const app = makeApp(configFor(), persistence, {
    authDependencies,
    trackingDemoService: {
      async resolveContactCompany(auth, contactId) {
        resolutionCalls += 1;
        assert.equal(auth.userId, userId);
        assert.equal(auth.role, currentRole);
        assert.equal(contactId, selectedContactId);
        return { companyId: selectedCompanyId };
      },
    },
  });
  const accessToken = issueAccessToken(userId, { secret: configFor().jwtSecret, expiresInSeconds: 600 });

  await withServer(app, async (baseUrl) => {
    const request = (body, token = accessToken) => fetch(`${baseUrl}/api/v1/tracking/demo-session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

    assert.equal((await request({ siteKey, contactId: selectedContactId }, null)).status, 401);
    currentRole = 'Marketing Manager';
    const marketingToken = issueAccessToken(userId, { secret: configFor().jwtSecret, expiresInSeconds: 600 });
    assert.equal((await request({ siteKey, contactId: selectedContactId }, marketingToken)).status, 403);
    assert.equal(resolutionCalls, 0);

    currentRole = 'Admin';
    const forgedCompany = await request({ siteKey, contactId: selectedContactId, companyId: '507f1f77bcf86cd799439015' });
    assert.equal(forgedCompany.status, 400);
    assert.equal(resolutionCalls, 0);

    const response = await request({ siteKey, contactId: selectedContactId });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(Object.hasOwn(body.data, 'visitorToken'), false);
    assert.equal(Object.hasOwn(body.data, 'contactId'), false);
    assert.equal(Object.hasOwn(body.data, 'email'), false);
    const cookie = response.headers.get('set-cookie').match(/__Host-mp_tracking=([^;]*)/)[1];
    const claims = verifyVisitorToken(cookie, { secret, siteId });
    assert.equal(claims.companyId, selectedCompanyId);

    const session = { cookie, data: body.data };
    const trackedEvent = event();
    const eventResponse = await submitCookie(baseUrl, session, [trackedEvent]);
    assert.equal(eventResponse.status, 200);
    assert.equal((await eventResponse.json()).data.results[0].status, 'accepted');
    const persisted = persistence.records.get(trackedEvent.eventId);
    assert.equal(persisted.companyId, selectedCompanyId);
    assert.equal(persisted.metadata._system.identification.method, 'selected_contact_company');
    assert.equal(persistence.company.intentScore, 5);
  });
});

function event(eventType = 'homepage_visit', extra = {}) {
  const metadata = eventType === 'brochure_download' ? { assetId: 'public-brochure-1' }
    : eventType === 'contact_form_submission' ? { formId }
      : undefined;
  return {
    eventId: randomUUID(),
    eventType,
    page: '/',
    ...(metadata ? { metadata } : {}),
    ...extra,
  };
}

async function submitCookie(baseUrl, session, events, headers = {}) {
  return fetch(`${baseUrl}/api/v1/tracking/events`, {
    method: 'POST',
    headers: {
      Origin: origin,
      Cookie: `__Host-mp_tracking=${session.cookie}`,
      'X-Tracking-CSRF': session.data.csrfToken,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({ events }),
  });
}

test('ingests all six approved event types with server-derived identity, association, and provenance', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const events = [
      event('homepage_visit'),
      event('product_page_visit', { page: '/product' }),
      event('pricing_page_visit', { page: '/pricing' }),
      event('brochure_download', { page: '/resources' }),
      event('contact_form_submission', { page: '/contact' }),
      event('repeated_visit'),
    ];
    const response = await submitCookie(baseUrl, session, events);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.data.results.map((item) => item.status), Array(6).fill('accepted'));
    assert.equal(persistence.records.size, 6);
    assert.equal(persistence.company.intentScore, 90);
    assert.equal(persistence.company.intentClassification, 'High');

    const pageVisit = persistence.records.get(events[0].eventId);
    assert.equal(pageVisit.companyId, companyId);
    assert.equal(pageVisit.visitorId, session.identity.visitorId);
    assert.equal(pageVisit.sessionId, session.identity.sessionId);
    assert.equal(pageVisit.metadata._system.identification.method, 'configured_site_mapping');
    assert.equal(pageVisit.metadata._system.identification.confidence, 'simulated');
    assert.equal(Object.hasOwn(pageVisit, 'siteId'), false);
    assert.equal(Object.hasOwn(pageVisit, 'createdBy'), false);
  });
});

test('whole batch validation rejects forged identifiers, unknown metadata, invalid event types, and oversized batches before writes', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const valid = event();
    const cases = [
      [{ ...valid, companyId }],
      [{ ...valid, visitorId: 'forged' }],
      [{ ...valid, sessionId: 'forged' }],
      [{ ...valid, metadata: { email: 'person@example.test' } }],
      [{ ...valid, metadata: { _system: { requestFingerprint: 'a'.repeat(64) } } }],
      [{ ...valid, eventType: 'unknown_event' }],
      Array.from({ length: 21 }, () => event()),
    ];
    for (const events of cases) {
      const response = await submitCookie(baseUrl, session, events);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, 'INVALID_INPUT');
      assert.equal(persistence.records.size, 0);
    }
  });
});

test('event timestamps enforce the approved past and future window and omit receipt time from fingerprints', async () => {
  let now = Date.now();
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence, { clock: () => now });
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl, now);
    const boundaryEvents = [
      event('homepage_visit', { occurredAt: new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString() }),
      event('homepage_visit', { occurredAt: new Date(now + 5 * 60 * 1000).toISOString() }),
    ];
    const accepted = await submitCookie(baseUrl, session, boundaryEvents);
    assert.equal(accepted.status, 200);
    assert.deepEqual((await accepted.json()).data.results.map(({ status }) => status), ['accepted', 'accepted']);

    const invalid = await submitCookie(baseUrl, session, [
      event('homepage_visit', { occurredAt: new Date(now - 30 * 24 * 60 * 60 * 1000 - 1).toISOString() }),
    ]);
    assert.equal(invalid.status, 400);

    const noTimestamp = event();
    const first = await submitCookie(baseUrl, session, [noTimestamp]);
    assert.equal((await first.json()).data.results[0].status, 'accepted');
    now += 1000;
    const retry = await submitCookie(baseUrl, session, [noTimestamp]);
    assert.equal((await retry.json()).data.results[0].status, 'duplicate');
  });
});

test('cookie ingestion rejects missing, invalid, expired, and wrong-site tokens plus missing or invalid CSRF', async () => {
  let now = Date.now();
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence, { clock: () => now });
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl, now);
    const validEvent = event();
    const missingToken = await fetch(`${baseUrl}/api/v1/tracking/events`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [validEvent] }),
    });
    assert.equal(missingToken.status, 401);
    assert.equal((await missingToken.json()).error.code, 'TRACKING_TOKEN_INVALID');

    const expiredAt = now - 60 * 24 * 60 * 60 * 1000;
    const invalidTokens = [
      'not-a-signed-token',
      issueVisitorToken(createTrackingIdentity({ siteId: 'another-site', now }), secret, now),
      issueVisitorToken(createTrackingIdentity({
        siteId, now: expiredAt, visitorExpiresAt: expiredAt + 1000, sessionExpiresAt: expiredAt + 500,
      }), secret, expiredAt),
      issueVisitorToken(createTrackingIdentity({
        siteId, now, visitorExpiresAt: now + 24 * 60 * 60 * 1000, sessionExpiresAt: now - 1000,
      }), secret, now),
    ];
    for (const token of invalidTokens) {
      const response = await fetch(`${baseUrl}/api/v1/tracking/events`, {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: `__Host-mp_tracking=${token}`,
          'X-Tracking-CSRF': session.data.csrfToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ events: [event()] }),
      });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, 'TRACKING_TOKEN_INVALID');
    }

    for (const csrf of [undefined, 'invalid-csrf']) {
      const response = await submitCookie(baseUrl, session, [validEvent], csrf ? { 'X-Tracking-CSRF': csrf } : { 'X-Tracking-CSRF': '' });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error.code, 'TRACKING_CSRF_INVALID');
    }

    const wrongOrigin = await fetch(`${baseUrl}/api/v1/tracking/events`, {
      method: 'POST',
      headers: {
        Origin: 'https://attacker.example',
        Cookie: `__Host-mp_tracking=${session.cookie}`,
        'X-Tracking-CSRF': session.data.csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ events: [event()] }),
    });
    assert.equal(wrongOrigin.status, 403);
    assert.equal((await wrongOrigin.json()).error.code, 'TRACKING_ORIGIN_INVALID');
    assert.equal(persistence.records.size, 0);
  });
});

test('local-storage event transport preserves its explicit token body and requires session CSRF', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor('localStorage'), persistence);
  await withServer(app, async (baseUrl) => {
    const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey }),
    });
    const session = (await bootstrap.json()).data;
    const accepted = await fetch(`${baseUrl}/api/v1/tracking/events`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Tracking-CSRF': session.csrfToken },
      body: JSON.stringify({ visitorToken: session.visitorToken, events: [event()] }),
    });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).data.results[0].status, 'accepted');

    const missingCsrf = await fetch(`${baseUrl}/api/v1/tracking/events`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorToken: session.visitorToken, events: [event()] }),
    });
    assert.equal(missingCsrf.status, 403);
  });
});

test('archived Company events persist only as visitor-only with server-owned archive provenance', async () => {
  const persistence = fakePersistence({ companyArchived: true });
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const input = event();
    const response = await submitCookie(baseUrl, session, [input]);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.results[0].status, 'accepted');
    const stored = persistence.records.get(input.eventId);
    assert.equal(Object.hasOwn(stored, 'companyId'), false);
    assert.equal(stored.metadata._system.associationStatus, 'unassociated_archived_company');
    assert.equal(stored.metadata._system.identification.confidence, 'simulated');
    assert.equal(persistence.company.intentScore, 0);
    assert.equal(persistence.scoreRefreshes, 0);
  });
});

test('when the configured Company record is unavailable, valid events remain visitor-only', async () => {
  const persistence = fakePersistence({ companyMissing: true });
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const input = event();
    const response = await submitCookie(baseUrl, session, [input]);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.results[0].status, 'accepted');
    const stored = persistence.records.get(input.eventId);
    assert.equal(Object.hasOwn(stored, 'companyId'), false);
    assert.equal(Object.hasOwn(stored.metadata._system, 'identification'), false);
    assert.equal(Object.hasOwn(stored.metadata._system, 'associationStatus'), false);
    assert.equal(typeof stored.metadata._system.requestFingerprint, 'string');
    assert.equal(persistence.company.intentScore, 0);
    assert.equal(persistence.scoreRefreshes, 0);
  });
});

test('same event ID and canonical payload is duplicate; changed payload conflicts without overwriting', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const original = event();
    const first = await submitCookie(baseUrl, session, [original]);
    assert.equal((await first.json()).data.results[0].status, 'accepted');
    const duplicate = await submitCookie(baseUrl, session, [original]);
    assert.equal((await duplicate.json()).data.results[0].status, 'duplicate');
    const changed = await submitCookie(baseUrl, session, [{ ...original, page: '/changed' }]);
    assert.equal((await changed.json()).data.results[0].status, 'conflict');
    assert.equal(persistence.records.size, 1);
    assert.equal(persistence.records.get(original.eventId).page, '/');
    assert.equal(persistence.company.intentScore, 5);
    assert.equal(persistence.scoreRefreshes, 1, 'duplicate and conflicting submissions do not recalculate score');
  });
});

test('Company Activity and score abort together when score persistence fails', async () => {
  const persistence = fakePersistence();
  persistence.CompanyModel.updateOne = async () => { throw new Error('score update failed'); };
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const input = event('pricing_page_visit');
    const response = await submitCookie(baseUrl, session, [input]);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.results[0].status, 'failed');
    assert.equal(persistence.records.has(input.eventId), false);
    assert.equal(persistence.company.intentScore, 0);
  });
});

test('concurrent duplicate requests rely on the unique insert outcome and persist exactly one record', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const repeated = event();
    const responses = await Promise.all([
      submitCookie(baseUrl, session, [repeated]),
      submitCookie(baseUrl, session, [repeated]),
    ]);
    const statuses = await Promise.all(responses.map(async (response) => (await response.json()).data.results[0].status));
    assert.deepEqual(statuses.sort(), ['accepted', 'duplicate']);
    assert.equal(persistence.records.size, 1);
    assert.equal(persistence.company.intentScore, 5);
  });
});

test('missing or stale verified eventId index fails closed before persistence', async () => {
  for (const indexState of ['unavailable', 'stale']) {
    const persistence = fakePersistence({ indexState });
    const app = makeApp(configFor(), persistence);
    await withServer(app, async (baseUrl) => {
      const session = await cookieSession(baseUrl);
      const response = await submitCookie(baseUrl, session, [event()]);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error.code, 'TRACKING_INGESTION_UNAVAILABLE');
      assert.equal(persistence.records.size, 0);
    });
  }
});

test('partial write failure returns per-event outcomes and retries preserve committed events', async () => {
  const failingEvent = event();
  const persistence = fakePersistence({ failOnceFor: [failingEvent.eventId] });
  const app = makeApp(configFor(), persistence);
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const committedEvent = event();
    const batch = [committedEvent, failingEvent];
    const partial = await submitCookie(baseUrl, session, batch);
    assert.equal(partial.status, 200);
    assert.deepEqual((await partial.json()).data.results.map(({ status }) => status), ['accepted', 'failed']);
    assert.equal(persistence.records.size, 1);

    const retry = await submitCookie(baseUrl, session, batch);
    assert.equal(retry.status, 200);
    assert.deepEqual((await retry.json()).data.results.map(({ status }) => status), ['duplicate', 'accepted']);
    assert.equal(persistence.records.size, 2);
    assert.equal(persistence.records.get(committedEvent.eventId).page, committedEvent.page);
    assert.equal(persistence.company.intentScore, 10, 'the retry scores the newly persisted Activity once and retains the first event once');
  });
});

test('event IP and site event budgets return 429 before any writes', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence, {
    eventRateLimitOptions: { limit: 100 },
    siteBudgetOptions: { limit: 2, windowMs: 60_000 },
  });
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const limited = await submitCookie(baseUrl, session, [event(), event(), event()]);
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'TRACKING_RATE_LIMITED');
    assert.match(limited.headers.get('retry-after'), /^\d+$/);
    assert.equal(persistence.records.size, 0);
  });
});

test('per-IP event request limit is enforced independently of the site event budget', async () => {
  const persistence = fakePersistence();
  const app = makeApp(configFor(), persistence, {
    eventRateLimitOptions: { limit: 2, windowMs: 60_000 },
  });
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    assert.equal((await submitCookie(baseUrl, session, [event()])).status, 200);
    assert.equal((await submitCookie(baseUrl, session, [event()])).status, 200);
    const limited = await submitCookie(baseUrl, session, [event()]);
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'TRACKING_RATE_LIMITED');
    assert.match(limited.headers.get('retry-after'), /^\d+$/);
    assert.equal(persistence.records.size, 2);
  });
});

test('tracking payloads and credentials are absent from captured logs', async () => {
  const entries = [];
  const logger = { info: (...entry) => entries.push(entry), warn: (...entry) => entries.push(entry), error: (...entry) => entries.push(entry) };
  const persistence = fakePersistence();
  const app = createApp({
    config: configFor(),
    logger,
    trackingIndexVerifier: persistence.trackingIndexVerifier,
    trackingDependencies: { ActivityModel: persistence.ActivityModel, CompanyModel: persistence.CompanyModel, logger },
  });
  await withServer(app, async (baseUrl) => {
    const session = await cookieSession(baseUrl);
    const payload = event('contact_form_submission', { metadata: { formId, email: 'private@example.test' } });
    const response = await submitCookie(baseUrl, session, [payload]);
    assert.equal(response.status, 400);
    const logs = JSON.stringify(entries);
    assert.equal(logs.includes(session.cookie), false);
    assert.equal(logs.includes(session.data.csrfToken), false);
    assert.equal(logs.includes('private@example.test'), false);
  });
});
