import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createTrackingIndexVerifier } from '../src/services/trackingIndexVerifier.js';
import { createTrackingIdentity, issueCsrfToken, issueRenewalCsrfToken, issueVisitorToken, isSessionExpired, trackingIdentityFromClaims, verifyCsrfToken, verifyRenewalCsrfToken, verifyVisitorToken } from '../src/utils/trackingTokens.js';

const secret = 'tracking-test-secret-with-at-least-32-characters';
const siteId = 'marketpulse-demo';
const siteKey = 'public-demo-site-key-123456';
const origin = 'https://demo.marketpulse.test';
const companyId = '507f1f77bcf86cd799439011';
const silentLogger = { info() {}, warn() {}, error() {} };

function configFor(mode = 'cookie', enabled = true) {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    CLIENT_URL: 'http://localhost:5173',
    JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
    TRACKING_ENABLED: String(enabled),
    TRACKING_TOKEN_MODE: mode,
    TRACKING_SITE_ID: siteId,
    TRACKING_SITE_KEY: siteKey,
    TRACKING_COMPANY_ID: companyId,
    TRACKING_FORM_ID: 'demo-contact',
    TRACKING_SECRET: secret,
    TRACKING_ORIGINS: origin,
  });
}

async function withServer(app, callback) {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

function makeApp(config, options = {}) {
  return createApp({ config, logger: silentLogger, ...options });
}

function cookieValue(setCookie) {
  const match = setCookie.match(/__Host-mp_tracking=([^;]*)/);
  assert.ok(match, 'expected tracking cookie');
  return match[1];
}

test('tracking config is disabled by default and validates explicit site/origin/mode configuration', () => {
  const defaults = loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters' });
  assert.equal(defaults.tracking.enabled, false);
  assert.deepEqual(defaults.tracking.origins, []);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters', TRACKING_ENABLED: 'yes' }), /TRACKING_ENABLED/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters', TRACKING_ENABLED: 'true' }), /TRACKING_SITE_ID/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters', TRACKING_ENABLED: 'true', TRACKING_SITE_ID: siteId, TRACKING_SITE_KEY: siteKey, TRACKING_COMPANY_ID: companyId, TRACKING_SECRET: secret, TRACKING_ORIGINS: 'https://demo.marketpulse.test/path' }), /TRACKING_ORIGINS/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters', TRACKING_TOKEN_MODE: 'automatic' }), /TRACKING_TOKEN_MODE/);
  assert.equal(configFor('cookie').tracking.tokenMode, 'cookie');
  assert.equal(configFor('localStorage').tracking.tokenMode, 'localStorage');
  assert.equal(configFor('cookie').tracking.sessionRateLimitMax, 10);
  assert.equal(configFor('cookie').tracking.sessionRateLimitWindowMs, 60_000);
  assert.equal(configFor('cookie').tracking.indexVerifyIntervalMs, 30_000);
  assert.equal(configFor('cookie').tracking.eventRateLimitMax, 60);
  assert.equal(configFor('cookie').tracking.siteEventLimitMax, 1000);
});

test('proxy trust remains disabled by default and accepts only configured exact IP addresses', () => {
  const base = { NODE_ENV: 'test', JWT_SECRET: 'test-only-secret-with-at-least-32-characters' };
  assert.deepEqual(loadConfig(base).trustedProxyAddresses, []);
  assert.deepEqual(loadConfig({ ...base, TRUSTED_PROXY_ADDRESSES: '127.0.0.1,::1' }).trustedProxyAddresses, ['127.0.0.1', '::1']);
  assert.throws(() => loadConfig({ ...base, TRUSTED_PROXY_ADDRESSES: '*' }), /TRUSTED_PROXY_ADDRESSES/);
  assert.throws(() => loadConfig({ ...base, TRUSTED_PROXY_ADDRESSES: '127.0.0.1,127.0.0.1' }), /TRUSTED_PROXY_ADDRESSES/);
  const defaultApp = makeApp(loadConfig(base));
  assert.equal(defaultApp.get('trust proxy'), false);
  const configuredApp = makeApp(loadConfig({ ...base, TRUSTED_PROXY_ADDRESSES: '127.0.0.1,::1' }));
  const trustProxy = configuredApp.get('trust proxy');
  assert.equal(trustProxy('127.0.0.1'), true);
  assert.equal(trustProxy('::1'), true);
  assert.equal(trustProxy('10.0.0.5'), false);
});

test('signed visitor proof has absolute visitor/session expiries and rejects invalid or wrong-site tokens', () => {
  const now = Date.now();
  const identity = createTrackingIdentity({
    siteId,
    visitorId: 'visitor-one',
    sessionId: 'session-one',
    now,
    visitorExpiresAt: now + 60_000,
    sessionExpiresAt: now + 30_000,
  });
  const token = issueVisitorToken(identity, secret, now);
  const claims = verifyVisitorToken(token, { secret, siteId, now: now + 29_000 });
  assert.equal(claims.visitorId, 'visitor-one');
  assert.equal(claims.sessionId, 'session-one');
  assert.equal(isSessionExpired(claims, now + 31_000), true);
  assert.throws(() => verifyVisitorToken(token, { secret, siteId: 'other-site', now }), /invalid/i);
  assert.throws(() => verifyVisitorToken('not-a-jwt', { secret, siteId, now }), /invalid/i);
  assert.throws(() => verifyVisitorToken(token, { secret, siteId, now: now + 61_000 }), /invalid/i);
});

test('signed demo visitor proof retains only the server-resolved Company association across renewal identity reconstruction', () => {
  const now = Date.now();
  const identity = createTrackingIdentity({ siteId, companyId, now });
  const claims = verifyVisitorToken(issueVisitorToken(identity, secret, now), { secret, siteId, now });
  assert.equal(claims.companyId, companyId);
  assert.equal(trackingIdentityFromClaims(claims).companyId, companyId);
  assert.equal(Object.hasOwn(claims, 'contactId'), false);
  assert.equal(Object.hasOwn(claims, 'email'), false);
});

test('CSRF proof is signed separately and bound to site, visitor, and session', () => {
  const now = Date.now();
  const identity = createTrackingIdentity({ siteId, visitorId: 'v1', sessionId: 's1', now });
  const visitorClaims = verifyVisitorToken(issueVisitorToken(identity, secret, now), { secret, siteId, now });
  const csrf = issueCsrfToken(identity, secret, now);
  const csrfClaims = verifyCsrfToken(csrf, visitorClaims, secret, now);
  assert.equal(csrfClaims.sessionId, 's1');
  assert.equal(csrfClaims.exp, visitorClaims.sessionExp);
  assert.throws(() => verifyCsrfToken(csrf, { ...visitorClaims, sessionId: 's2' }, secret, now), /invalid/i);
  assert.throws(() => verifyCsrfToken(csrf, visitorClaims, 'different-tracking-secret-that-is-long-enough', now), /invalid/i);

  const renewalCsrf = issueRenewalCsrfToken(identity, secret, now);
  const renewalClaims = verifyRenewalCsrfToken(renewalCsrf, visitorClaims, secret, now);
  assert.equal(renewalClaims.siteId, siteId);
  assert.equal(renewalClaims.visitorId, 'v1');
  assert.equal(Object.hasOwn(renewalClaims, 'sessionId'), false);
  assert.equal(renewalClaims.exp, visitorClaims.exp);
  assert.throws(() => verifyRenewalCsrfToken(renewalCsrf, { ...visitorClaims, visitorId: 'other' }, secret, now), /invalid/i);
  assert.throws(() => verifyRenewalCsrfToken(renewalCsrf, { ...visitorClaims, siteId: 'other' }, secret, now), /invalid/i);
});

test('cookie bootstrap hides visitor token and withdrawal clears the exact cookie attributes', async () => {
  const logs = [];
  const logger = { info: (...args) => logs.push(args), warn: (...args) => logs.push(args), error: (...args) => logs.push(args) };
  const app = createApp({ config: configFor('cookie'), logger });
  await withServer(app, async (baseUrl) => {
    const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(bootstrap.status, 201);
    assert.equal(bootstrap.headers.get('cache-control'), 'no-store');
    const cookieHeader = bootstrap.headers.get('set-cookie');
    assert.match(cookieHeader, /__Host-mp_tracking=/);
    assert.match(cookieHeader, /Secure/i);
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Strict/i);
    assert.match(cookieHeader, /Path=\//i);
    assert.doesNotMatch(cookieHeader, /Domain=/i);
    const cookie = cookieValue(cookieHeader);
    const body = await bootstrap.json();
    assert.equal(body.success, true);
    assert.equal(typeof body.data.csrfToken, 'string');
    assert.equal(typeof body.data.renewalCsrfToken, 'string');
    assert.equal(typeof body.data.sessionExpiresAt, 'string');
    assert.equal(typeof body.data.visitorExpiresAt, 'string');
    assert.equal(Object.hasOwn(body.data, 'visitorToken'), false);
    assert.equal(body.data.visitorExpiresAt, new Date(verifyVisitorToken(cookie, { secret, siteId }).exp * 1000).toISOString());

    const deleted = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: `__Host-mp_tracking=${cookie}`, 'X-Tracking-CSRF': body.data.csrfToken },
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { success: true, data: { cleared: true } });
    const clearCookie = deleted.headers.get('set-cookie');
    assert.match(clearCookie, /__Host-mp_tracking=/);
    assert.match(clearCookie, /Max-Age=0/i);
    assert.match(clearCookie, /Expires=Thu, 01 Jan 1970/i);
    assert.match(clearCookie, /Secure/i);
    assert.match(clearCookie, /HttpOnly/i);
    assert.match(clearCookie, /SameSite=Strict/i);
    assert.match(clearCookie, /Path=\//i);
    assert.doesNotMatch(clearCookie, /Domain=/i);
    assert.equal(JSON.stringify(logs).includes(cookie), false);
    assert.equal(JSON.stringify(logs).includes(body.data.csrfToken), false);
  });
});

test('cookie withdrawal rejects missing and context-mismatched CSRF before clearing', async () => {
  const app = makeApp(configFor('cookie'));
  await withServer(app, async (baseUrl) => {
    const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ siteKey }),
    });
    const cookie = cookieValue(bootstrap.headers.get('set-cookie'));
    const { data } = await bootstrap.json();
    const missing = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'DELETE', headers: { Origin: origin, Cookie: `__Host-mp_tracking=${cookie}` },
    });
    assert.equal(missing.status, 403);
    assert.deepEqual(await missing.json(), { success: false, error: { code: 'TRACKING_CSRF_INVALID', message: 'Tracking request could not be verified' } });
    const wrongSessionIdentity = trackingIdentityFromClaims(verifyVisitorToken(cookie, { secret, siteId }));
    wrongSessionIdentity.sessionId = 'different-session';
    const wrongCsrf = issueCsrfToken(wrongSessionIdentity, secret);
    const mismatch = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'DELETE', headers: { Origin: origin, Cookie: `__Host-mp_tracking=${cookie}`, 'X-Tracking-CSRF': wrongCsrf },
    });
    assert.equal(mismatch.status, 403);
    assert.equal(data.visitorExpiresAt.length > 0, true);
    assert.equal(mismatch.headers.has('set-cookie'), false);
  });
});

test('session renewal rejects malformed, expired, and wrong-site proofs with one safe response', async () => {
  const app = makeApp(configFor('cookie'));
  const now = Date.now();
  const malformed = 'not-a-signed-token';
  const wrongSite = issueVisitorToken(createTrackingIdentity({ siteId: 'another-site', now }), secret, now);
  const expiredAt = now - 60 * 24 * 60 * 60 * 1000;
  const expired = issueVisitorToken(createTrackingIdentity({
    siteId,
    visitorId: 'expired-visitor',
    sessionId: 'expired-session',
    now: expiredAt,
    visitorExpiresAt: expiredAt + 1000,
    sessionExpiresAt: expiredAt + 500,
  }), secret, expiredAt);

  await withServer(app, async (baseUrl) => {
    for (const token of [malformed, wrongSite, expired]) {
      const response = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: `__Host-mp_tracking=${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ siteKey }),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), {
        success: false,
        error: { code: 'TRACKING_TOKEN_INVALID', message: 'Tracking token is invalid' },
      });
      assert.equal(response.headers.has('set-cookie'), false);
    }
  });
});

test('cookie renewal CSRF protects existing cookies and permits renewal after session expiry', async () => {
  let now = Date.now();
  const app = makeApp(configFor('cookie'), { trackingDependencies: { clock: () => now } });

  await withServer(app, async (baseUrl) => {
    const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(bootstrap.status, 201);
    const initialCookie = cookieValue(bootstrap.headers.get('set-cookie'));
    const initialData = (await bootstrap.json()).data;
    const initialClaims = verifyVisitorToken(initialCookie, { secret, siteId, now });

    const wrongSiteCsrf = issueRenewalCsrfToken({
      ...trackingIdentityFromClaims(initialClaims),
      siteId: 'another-site',
    }, secret, now);
    const expiredCsrf = issueRenewalCsrfToken(
      trackingIdentityFromClaims(initialClaims), secret, now, now + 1000,
    );

    for (const csrfToken of [undefined, 'invalid-renewal-proof', wrongSiteCsrf]) {
      const headers = {
        Origin: origin,
        Cookie: `__Host-mp_tracking=${initialCookie}`,
        'Content-Type': 'application/json',
      };
      if (csrfToken) headers['X-Tracking-CSRF'] = csrfToken;
      const response = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'POST', headers, body: JSON.stringify({ siteKey }),
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        success: false,
        error: { code: 'TRACKING_CSRF_INVALID', message: 'Tracking request could not be verified' },
      });
      assert.equal(response.headers.has('set-cookie'), false);
    }

    now += 2000;
    const expiredCsrfResponse = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: `__Host-mp_tracking=${initialCookie}`,
        'Content-Type': 'application/json',
        'X-Tracking-CSRF': expiredCsrf,
      },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(expiredCsrfResponse.status, 403);
    assert.equal((await expiredCsrfResponse.json()).error.code, 'TRACKING_CSRF_INVALID');

    const renewed = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: `__Host-mp_tracking=${initialCookie}`,
        'Content-Type': 'application/json',
        'X-Tracking-CSRF': initialData.renewalCsrfToken,
      },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(renewed.status, 201);
    const renewedCookie = cookieValue(renewed.headers.get('set-cookie'));
    const renewedData = (await renewed.json()).data;
    const renewedClaims = verifyVisitorToken(renewedCookie, { secret, siteId, now });
    assert.equal(renewedClaims.visitorId, initialClaims.visitorId);
    assert.equal(renewedClaims.sessionId, initialClaims.sessionId);
    assert.equal(renewedClaims.exp, initialClaims.exp);

    now = initialClaims.sessionExp * 1000 + 1000;
    const afterSessionExpiry = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: `__Host-mp_tracking=${renewedCookie}`,
        'Content-Type': 'application/json',
        'X-Tracking-CSRF': renewedData.renewalCsrfToken,
      },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(afterSessionExpiry.status, 201);
    const newClaims = verifyVisitorToken(cookieValue(afterSessionExpiry.headers.get('set-cookie')), { secret, siteId, now });
    assert.equal(newClaims.visitorId, initialClaims.visitorId);
    assert.notEqual(newClaims.sessionId, initialClaims.sessionId);
    assert.equal(newClaims.exp, initialClaims.exp);
  });
});

test('local-storage mode explicitly returns the visitor token and does not set a cookie', async () => {
  const app = makeApp(configFor('localStorage'));
  await withServer(app, async (baseUrl) => {
    const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal(bootstrap.status, 201);
    assert.equal(bootstrap.headers.has('set-cookie'), false);
    const { data } = await bootstrap.json();
    assert.equal(typeof data.visitorToken, 'string');
    assert.equal(typeof data.csrfToken, 'string');

    const renewed = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey, visitorToken: data.visitorToken }),
    });
    assert.equal(renewed.status, 201);
    const renewedData = (await renewed.json()).data;
    assert.equal(typeof renewedData.visitorToken, 'string');
    assert.equal(Object.hasOwn(renewedData, 'renewalCsrfToken'), false);

    const withdrawal = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'DELETE',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Tracking-CSRF': renewedData.csrfToken },
      body: JSON.stringify({ visitorToken: renewedData.visitorToken }),
    });
    assert.equal(withdrawal.status, 200);
    assert.deepEqual(await withdrawal.json(), { success: true, data: { cleared: true } });
  });
});

test('tracking origin, site key, and configured transport are enforced without credentialed CORS', async () => {
  const app = makeApp(configFor('cookie'));
  await withServer(app, async (baseUrl) => {
    const missingOrigin = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteKey }),
    });
    assert.equal(missingOrigin.status, 403);
    const wrongOrigin = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ siteKey }),
    });
    assert.equal(wrongOrigin.status, 403);
    const wrongKey = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ siteKey: 'another-public-site-key-123' }),
    });
    assert.equal(wrongKey.status, 404);
    assert.equal(wrongKey.headers.get('access-control-allow-credentials'), null);
    const modeOverride = await fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ siteKey, visitorToken: 'fallback-token-is-not-accepted-in-cookie-mode' }),
    });
    assert.equal(modeOverride.status, 400);
  });
});

test('session bootstrap rate limit returns a consistent 429 envelope', async () => {
  const app = makeApp(configFor('cookie'), {
    trackingDependencies: { sessionRateLimitOptions: { limit: 2, windowMs: 60_000 } },
  });
  await withServer(app, async (baseUrl) => {
    const bootstrap = () => fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteKey }),
    });
    assert.equal((await bootstrap()).status, 201);
    assert.equal((await bootstrap()).status, 201);
    const limited = await bootstrap();
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), {
      success: false,
      error: { code: 'TRACKING_RATE_LIMITED', message: 'Tracking request limit exceeded' },
    });
    assert.ok(limited.headers.has('ratelimit-limit'));
    assert.match(limited.headers.get('retry-after'), /^\d+$/);
  });
});

test('stateless concurrent renewal can issue distinct sessions without extending visitor expiry', async () => {
  const app = makeApp(configFor('cookie'));
  await withServer(app, async (baseUrl) => {
    const now = Date.now();
    const oldVisitorExpiry = now + 10 * 60_000;
    const expiredSession = createTrackingIdentity({
      siteId,
      visitorId: 'same-visitor',
      sessionId: 'expired-session',
      now,
      visitorExpiresAt: oldVisitorExpiry,
      sessionExpiresAt: now - 60_000,
    });
    const oldToken = issueVisitorToken(expiredSession, secret, now - 120_000);
    const renew = () => fetch(`${baseUrl}/api/v1/tracking/session`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: `__Host-mp_tracking=${oldToken}`,
        'Content-Type': 'application/json',
        'X-Tracking-CSRF': issueRenewalCsrfToken(expiredSession, secret, now - 120_000),
      },
      body: JSON.stringify({ siteKey }),
    });
    const [first, second] = await Promise.all([renew(), renew()]);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const firstToken = cookieValue(first.headers.get('set-cookie'));
    const secondToken = cookieValue(second.headers.get('set-cookie'));
    const firstClaims = verifyVisitorToken(firstToken, { secret, siteId });
    const secondClaims = verifyVisitorToken(secondToken, { secret, siteId });
    assert.equal(firstClaims.visitorId, 'same-visitor');
    assert.equal(secondClaims.visitorId, 'same-visitor');
    assert.notEqual(firstClaims.sessionId, secondClaims.sessionId);
    assert.equal(firstClaims.exp, secondClaims.exp);
    assert.equal(firstClaims.exp, Math.floor(oldVisitorExpiry / 1000));
    assert.ok(firstClaims.sessionExp <= firstClaims.exp);
    assert.ok(secondClaims.sessionExp <= secondClaims.exp);
  });
});

test('index verifier validates exact unique key, caches, fails closed when stale, and recovers', async () => {
  let now = 100_000;
  let indexes = [{ name: '_id_', key: { _id: 1 } }, { name: 'activity_event_id_unique', key: { eventId: 1 }, unique: true }];
  let calls = 0;
  let connected = true;
  const verifier = createTrackingIndexVerifier({
    enabled: true,
    intervalMs: 30_000,
    clock: () => now,
    isDatabaseConnected: () => connected,
    collectionProvider: () => ({ listIndexes: () => ({ toArray: async () => { calls += 1; return indexes; } }) }),
  });
  assert.equal((await verifier.verify()).state, 'available');
  assert.equal(calls, 1);
  assert.equal(verifier.getStatus().lastVerifiedAt, 100_000);
  await verifier.verify();
  assert.equal(calls, 1);

  now += 30_001;
  assert.equal(verifier.getStatus().reason, 'verification_stale');
  indexes = [{ name: '_id_', key: { _id: 1 } }];
  assert.equal((await verifier.ensureFresh()).reason, 'event_id_unique_index_missing');
  assert.equal(calls, 2);
  now += 5_000;
  assert.equal((await verifier.verify()).reason, 'event_id_unique_index_missing');
  assert.equal(calls, 2);

  now += 30_001;
  indexes = [{ name: '_id_', key: { _id: 1 } }, { name: 'eventId_1', key: { eventId: 1 }, unique: false }];
  assert.equal((await verifier.verify()).reason, 'event_id_index_not_unique');
  now += 30_001;
  indexes = [{ name: '_id_', key: { _id: 1 } }, { name: 'activity_event_id_unique', key: { eventId: 1 }, unique: true }];
  assert.equal((await verifier.verify()).state, 'available');
  connected = false;
  assert.equal(verifier.getStatus().reason, 'database_disconnected');
  connected = true;
  await verifier.stop();
});

test('index catalog failures are unavailable and readiness reports capability without changing database readiness', async () => {
  let now = 1_000;
  const verifier = createTrackingIndexVerifier({
    enabled: true,
    intervalMs: 30_000,
    clock: () => now,
    isDatabaseConnected: () => true,
    collectionProvider: () => ({ listIndexes: () => ({ toArray: async () => { throw new Error('private database details'); } }) }),
  });
  const status = await verifier.verify();
  assert.deepEqual(status, { state: 'unavailable', reason: 'index_catalog_unavailable', lastVerifiedAt: null });

  const config = configFor('cookie');
  const app = makeApp(config, { trackingIndexVerifier: verifier, databaseStatus: () => true });
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: {
        status: 'ready',
        dependencies: { database: 'connected', trackingIngestion: 'unavailable' },
        trackingIndexVerifiedAt: null,
        trackingIngestionReason: 'index_catalog_unavailable',
      },
    });
  });
  now += 30_001;
  await verifier.stop();
});
