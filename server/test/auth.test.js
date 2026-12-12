import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import test from 'node:test';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { issueAccessToken, verifyAccessToken } from '../src/utils/accessToken.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { ROLES } from '../src/utils/roles.js';
import { issueWorkspaceCsrfToken, verifyWorkspaceCsrfToken, workspaceCookieOptions } from '../src/utils/workspaceSession.js';

const secret = 'test-secret-is-long-enough-for-hmac-sha256-123456';
const productionSecret = randomBytes(48).toString('base64url');
const password = 'Correct Horse Battery Staple!';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const passwordHash = await hashPassword(password, config.bcryptSaltRounds);
const allRoles = Object.values(ROLES);

function makeUser(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.test',
    passwordHash,
    role: ROLES.ADMIN,
    isActive: true,
    ...overrides,
  };
}

function makeUserModel(users) {
  return {
    findOne({ email }) {
      return { select: async () => users.find((user) => user.email === email) || null };
    },
    async findById(id) {
      return users.find((user) => String(user._id) === String(id)) || null;
    },
    async updateOne(filter, update) {
      const user = users.find((entry) => String(entry._id) === String(filter._id));
      if (!user) return { matchedCount: 0 };
      user.authTokenVersion = (user.authTokenVersion || 0) + (update.$inc?.authTokenVersion || 0);
      return { matchedCount: 1 };
    },
  };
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

function appFor(users, { logger = { info() {}, warn() {}, error() {} }, ...overrides } = {}) {
  return createApp({
    config,
    logger,
    authDependencies: {
      UserModel: makeUserModel(users),
      ...overrides,
    },
  });
}

async function login(origin, credentials = { email: 'ADA@example.test', password }) {
  return fetch(`${origin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
}

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

function tokenFromCookie(header) {
  return header.split(';', 1)[0].slice('marketpulse_workspace_session='.length);
}

test('bcrypt password APIs hash and verify asynchronously', async () => {
  const hash = await hashPassword(password, 10);
  assert.notEqual(hash, password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
  assert.throws(() => hashPassword(password, 8), /between 10 and 14/);
  assert.throws(() => hashPassword('😀'.repeat(19), 10), /72 UTF-8 bytes/);
});

test('valid login normalizes email, issues minimal JWT and returns safe user profile', async () => {
  const user = makeUser();
  await withServer(appFor([user]), async (origin) => {
    const response = await login(origin);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.expiresIn, 900);
    assert.equal(Object.hasOwn(body.data, 'accessToken'), false);
    assert.deepEqual(body.data.user, {
      id: String(user._id), firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.test', role: ROLES.ADMIN,
    });
    assert.equal(JSON.stringify(body).includes('passwordHash'), false);
    assert.equal(JSON.stringify(body).includes(passwordHash), false);
    const accessToken = tokenFromCookie(response.headers.get('set-cookie'));
    const claims = verifyAccessToken(accessToken, secret);
    assert.equal(claims.sub, String(user._id));
    assert.equal(claims.exp - claims.iat, 900);
    assert.deepEqual(Object.keys(claims).sort(), ['aud', 'authVersion', 'exp', 'iat', 'iss', 'jti', 'sub']);

    const me = await fetch(`${origin}/api/v1/auth/me`, { headers: bearer(accessToken) });
    assert.equal(me.status, 200);
    const meBody = await me.json();
    assert.deepEqual(meBody.data.user, body.data.user);
    assert.equal(JSON.stringify(meBody).includes('passwordHash'), false);
  });
});

test('login sets a host-only HttpOnly workspace cookie and /me restores it with a bound CSRF token', async () => {
  const user = makeUser();
  await withServer(appFor([user]), async (origin) => {
    const response = await login(origin);
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /^marketpulse_workspace_session=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\//i);
    assert.doesNotMatch(cookie, /Domain=/i);
    assert.doesNotMatch(cookie, /Secure/i);
    const loginBody = await response.json();
    assert.equal(typeof loginBody.data.csrfToken, 'string');
    const cookiePair = cookie.split(';', 1)[0];

    const restored = await fetch(`${origin}/api/v1/auth/me`, { headers: { cookie: cookiePair } });
    assert.equal(restored.status, 200);
    const body = await restored.json();
    assert.deepEqual(body.data.user, loginBody.data.user);
    assert.equal(body.data.csrfToken, loginBody.data.csrfToken);
    assert.equal(Object.hasOwn(body.data, 'accessToken'), false);
    assert.equal(JSON.stringify(body).includes('passwordHash'), false);
  });
});

test('production workspace session cookie is Secure, HttpOnly, host-only, and bounded to the configured token lifetime', () => {
  const options = workspaceCookieOptions({ nodeEnv: 'production', maxAge: 900000 });
  assert.deepEqual(options, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 900000 });
  assert.equal(Object.hasOwn(options, 'domain'), false);
});

test('workspace CSRF tokens are bound to the exact JWT, user, and absolute expiry', () => {
  const user = makeUser();
  const sessionToken = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  const claims = verifyAccessToken(sessionToken, secret);
  const csrf = issueWorkspaceCsrfToken(sessionToken, claims, secret);
  assert.equal(verifyWorkspaceCsrfToken(csrf, sessionToken, claims, secret), true);

  const otherToken = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  assert.equal(verifyWorkspaceCsrfToken(csrf, otherToken, verifyAccessToken(otherToken, secret), secret), false);

  const expiredToken = issueAccessToken(user._id, { secret, expiresInSeconds: -1 });
  const expiredClaims = jwt.decode(expiredToken);
  const expiredCsrf = issueWorkspaceCsrfToken(expiredToken, expiredClaims, secret);
  assert.equal(verifyWorkspaceCsrfToken(expiredCsrf, expiredToken, expiredClaims, secret), false);
});

test('cookie-authenticated state changes require a session-bound CSRF token and logout clears the cookie', async () => {
  const user = makeUser();
  const disconnectedUsers = [];
  await withServer(appFor([user], { logoutSession: async (userId) => disconnectedUsers.push(userId) }), async (origin) => {
    const response = await login(origin);
    const cookiePair = response.headers.get('set-cookie').split(';', 1)[0];
    const sessionJwt = tokenFromCookie(response.headers.get('set-cookie'));
    const csrfToken = (await response.json()).data.csrfToken;
    const logoutUrl = `${origin}/api/v1/auth/logout`;

    for (const headers of [{ cookie: cookiePair }, { cookie: cookiePair, 'x-csrf-token': 'invalid-token' }]) {
      const denied = await fetch(logoutUrl, { method: 'POST', headers });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error.code, 'CSRF_TOKEN_INVALID');
    }

    const loggedOut = await fetch(logoutUrl, { method: 'POST', headers: { cookie: cookiePair, 'x-csrf-token': csrfToken } });
    assert.equal(loggedOut.status, 200);
    assert.deepEqual(disconnectedUsers, [String(user._id)]);
    const cleared = loggedOut.headers.get('set-cookie');
    assert.match(cleared, /^marketpulse_workspace_session=/);
    assert.match(cleared, /HttpOnly/i);
    assert.match(cleared, /SameSite=Lax/i);
    assert.match(cleared, /Path=\//i);
    assert.match(cleared, /Max-Age=0/i);
    const afterLogout = await fetch(`${origin}/api/v1/auth/me`);
    assert.equal(afterLogout.status, 401, 'the browser no longer has an authentication cookie after applying the clearing response');
    const revokedBearer = await fetch(`${origin}/api/v1/auth/me`, { headers: bearer(sessionJwt) });
    assert.equal(revokedBearer.status, 401, 'logout invalidates the server-verified JWT version too');
  });
});

test('expired, invalid, inactive-user and missing cookie sessions are rejected', async () => {
  const inactive = makeUser({ isActive: false });
  const active = makeUser();
  const app = appFor([inactive, active]);
  await withServer(app, async (origin) => {
    const expired = issueAccessToken(active._id, { secret, expiresInSeconds: -1 });
    const validInactive = issueAccessToken(inactive._id, { secret, expiresInSeconds: 900 });
    for (const cookie of ['', 'marketpulse_workspace_session=not-a-jwt', `marketpulse_workspace_session=${expired}`, `marketpulse_workspace_session=${validInactive}`]) {
      const response = await fetch(`${origin}/api/v1/auth/me`, { headers: cookie ? { cookie } : {} });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
    }
  });
});

test('CORS permits credentials only from the configured workspace origin', async () => {
  const clientConfig = loadConfig({ NODE_ENV: 'test', CLIENT_URL: 'http://localhost:5173', JWT_SECRET: secret });
  await withServer(createApp({ config: clientConfig, authDependencies: { UserModel: makeUserModel([]) } }), async (origin) => {
    const allowed = await fetch(`${origin}/api/v1/health`, { headers: { origin: 'http://localhost:5173' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    const unrelated = await fetch(`${origin}/api/v1/health`, { headers: { origin: 'http://evil.example' } });
    assert.equal(unrelated.headers.get('access-control-allow-origin'), null);
    assert.equal(unrelated.headers.get('access-control-allow-credentials'), null);
    const forgedLogin = await fetch(`${origin}/api/v1/auth/login`, {
      method: 'POST',
      headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.test', password }),
    });
    assert.equal(forgedLogin.status, 403);
    assert.equal((await forgedLogin.json()).error.code, 'ORIGIN_NOT_ALLOWED');
  });
});

test('wrong password and unknown email return indistinguishable generic errors', async () => {
  const user = makeUser();
  const entries = [];
  await withServer(appFor([user], { logger: { info: (...args) => entries.push(args), warn() {}, error() {} } }), async (origin) => {
    const wrongPassword = await login(origin, { email: user.email, password: 'incorrect' });
    const unknownEmail = await login(origin, { email: 'unknown@example.test', password });
    assert.equal(wrongPassword.status, 401);
    const wrongBody = await wrongPassword.json();
    const unknownBody = await unknownEmail.json();
    assert.deepEqual(wrongBody, unknownBody);
    assert.deepEqual(wrongBody, {
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    });
  });
  assert.equal(JSON.stringify(entries).includes(password), false);
  assert.equal(JSON.stringify(entries).includes(passwordHash), false);
});

test('inactive login is rejected with the generic credential response', async () => {
  const user = makeUser({ isActive: false });
  await withServer(appFor([user]), async (origin) => {
    const response = await login(origin, { email: user.email, password });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    });
  });
});

test('corrupt stored password hashes fail as generic credentials without an unhandled error', async () => {
  const user = makeUser({ passwordHash: 'not-a-bcrypt-hash' });
  await withServer(appFor([user]), async (origin) => {
    const response = await login(origin, { email: user.email, password });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, 'INVALID_CREDENTIALS');
  });
});

test('login rejects missing, malformed and oversized credentials without exposing internals', async () => {
  await withServer(appFor([]), async (origin) => {
    const cases = [
      {},
      { password },
      { email: 'ada@example.test' },
      { email: 'invalid-email', password },
      { email: 'ada@example.test', password: '' },
      { email: 'ada@example.test', password: 'x'.repeat(73) },
    ];
    for (const credentials of cases) {
      const response = await login(origin, credentials);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        success: false,
        error: { code: 'INVALID_AUTH_INPUT', message: 'A valid email and password are required' },
      });
    }
  });
});

test('authentication rejects missing, malformed, invalid-signature and expired tokens', async () => {
  const user = makeUser();
  const app = appFor([user]);
  const validToken = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  const wrongSignature = issueAccessToken(user._id, { secret: `${secret}-wrong`, expiresInSeconds: 900 });
  const expired = issueAccessToken(user._id, { secret, expiresInSeconds: -1 });
  await withServer(app, async (origin) => {
    for (const headers of [{}, bearer('not.a.jwt'), bearer(wrongSignature), bearer(expired)]) {
      const response = await fetch(`${origin}/api/v1/auth/me`, { headers });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), {
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
    }
  });
});

test('authentication rejects deleted and inactive accounts', async () => {
  const deletedUser = makeUser();
  const inactiveUser = makeUser({ isActive: false });
  const app = appFor([inactiveUser]);
  await withServer(app, async (origin) => {
    for (const user of [deletedUser, inactiveUser]) {
      const token = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
      const response = await fetch(`${origin}/api/v1/auth/me`, { headers: bearer(token) });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, 'UNAUTHORIZED');
    }
  });
});

test('role authorization grants only the current database role and rejects unauthenticated requests first', async () => {
  const users = allRoles.map((role) => makeUser({ role }));
  const app = appFor(users);
  await withServer(app, async (origin) => {
    const missing = await fetch(`${origin}/api/v1/_test/auth/admin`);
    assert.equal(missing.status, 401);
    for (const [index, role] of allRoles.entries()) {
      const token = issueAccessToken(users[index]._id, { secret, expiresInSeconds: 900 });
      const route = role === ROLES.ADMIN ? 'admin'
        : role === ROLES.SALES_MANAGER ? 'sales-manager'
          : role === ROLES.SALES_REPRESENTATIVE ? 'sales-representative' : 'marketing-manager';
      const allowed = await fetch(`${origin}/api/v1/_test/auth/${route}`, { headers: bearer(token) });
      assert.equal(allowed.status, 200, `${role} should access its demo route`);
      const otherRole = allRoles[(index + 1) % allRoles.length];
      const otherRoute = otherRole === ROLES.ADMIN ? 'admin'
        : otherRole === ROLES.SALES_MANAGER ? 'sales-manager'
          : otherRole === ROLES.SALES_REPRESENTATIVE ? 'sales-representative' : 'marketing-manager';
      const denied = await fetch(`${origin}/api/v1/_test/auth/${otherRoute}`, { headers: bearer(token) });
      assert.equal(denied.status, 403, `${role} must not access ${otherRole} demo route`);
    }
  });
});

test('authorization denies unknown roles on role-specific and any-authenticated routes', async () => {
  const user = makeUser({ role: 'Unknown Role' });
  const app = appFor([user]);
  const token = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  await withServer(app, async (origin) => {
    const denied = await fetch(`${origin}/api/v1/_test/auth/admin`, { headers: bearer(token) });
    assert.equal(denied.status, 403);
    const deniedAny = await fetch(`${origin}/api/v1/_test/auth/authenticated`, { headers: bearer(token) });
    assert.equal(deniedAny.status, 403);
  });

  const approved = makeUser({ role: ROLES.MARKETING_MANAGER });
  await withServer(appFor([approved]), async (origin) => {
    const approvedToken = issueAccessToken(approved._id, { secret, expiresInSeconds: 900 });
    const response = await fetch(`${origin}/api/v1/_test/auth/authenticated`, { headers: bearer(approvedToken) });
    assert.equal(response.status, 200);
  });
});

test('role changes take effect immediately because middleware reloads the user', async () => {
  const user = makeUser({ role: ROLES.ADMIN });
  const token = issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  await withServer(appFor([user]), async (origin) => {
    user.role = ROLES.SALES_REPRESENTATIVE;
    const admin = await fetch(`${origin}/api/v1/_test/auth/admin`, { headers: bearer(token) });
    const sales = await fetch(`${origin}/api/v1/_test/auth/sales-representative`, { headers: bearer(token) });
    assert.equal(admin.status, 403);
    assert.equal(sales.status, 200);
  });
});

test('login ignores a client-supplied role and authorization uses the stored role', async () => {
  const user = makeUser({ role: ROLES.SALES_REPRESENTATIVE });
  await withServer(appFor([user]), async (origin) => {
    const response = await login(origin, { email: user.email, password, role: ROLES.ADMIN });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';', 1)[0];
    const admin = await fetch(`${origin}/api/v1/_test/auth/admin?userId=forged-admin&role=Admin`, {
      headers: { cookie, 'x-user-id': 'forged-admin', 'x-user-role': ROLES.ADMIN },
    });
    const sales = await fetch(`${origin}/api/v1/_test/auth/sales-representative`, { headers: { cookie } });
    assert.equal(admin.status, 403);
    assert.equal(sales.status, 200);
  });
});

test('database failures return sanitized errors', async () => {
  const loggerEntries = [];
  const failingModel = {
    findOne() { return { select: async () => { throw new Error('secret database failure'); } }; },
    async findById() { throw new Error('secret database failure'); },
  };
  await withServer(createApp({
    config,
    logger: { info() {}, warn() {}, error: (...args) => loggerEntries.push(args) },
    authDependencies: { UserModel: failingModel },
  }), async (origin) => {
    const response = await login(origin);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' },
    });
    const userId = new mongoose.Types.ObjectId();
    const token = issueAccessToken(userId, { secret, expiresInSeconds: 900 });
    const me = await fetch(`${origin}/api/v1/auth/me`, { headers: bearer(token) });
    assert.equal(me.status, 500);
    assert.deepEqual(await me.json(), {
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' },
    });
  });
  assert.equal(JSON.stringify(loggerEntries).includes('secret database failure'), false);
});

test('login rate limiter returns a consistent 429 response', async () => {
  const app = appFor([], { rateLimitOptions: { limit: 2, windowMs: 60_000 } });
  assert.equal(app.get('trust proxy'), false);
  await withServer(app, async (origin) => {
    assert.equal((await login(origin, { email: 'unknown@example.test', password })).status, 401);
    assert.equal((await login(origin, { email: 'unknown@example.test', password })).status, 401);
    const limited = await fetch(`${origin}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' },
      body: JSON.stringify({ email: 'unknown@example.test', password }),
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Please try again later.' },
    });
    assert.equal((await fetch(`${origin}/api/v1/health`)).status, 200);
    assert.equal((await fetch(`${origin}/api/v1/auth/me`)).status, 401);
  });
});

test('development protected demo routes are absent in production', async () => {
  const productionConfig = loadConfig({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://marketpulse.example',
    MONGODB_URI: 'mongodb://db.example/marketpulse',
    JWT_SECRET: productionSecret,
  });
  assert.equal(productionConfig.loginRateLimitMax, 10);
  assert.equal(productionConfig.loginRateLimitWindowMs, 15 * 60 * 1000);
  await withServer(createApp({ config: productionConfig }), async (origin) => {
    const response = await fetch(`${origin}/api/v1/_test/auth/admin`);
    assert.equal(response.status, 404);
  });
});

test('JWT startup configuration rejects missing, short, placeholder production secrets and unsafe expiry', () => {
  assert.equal(config.loginRateLimitMax, 10);
  assert.equal(config.loginRateLimitWindowMs, 15 * 60 * 1000);
  assert.throws(() => loadConfig({ NODE_ENV: 'test' }), /JWT_SECRET is required/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'short' }), /at least 32 characters/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', CLIENT_URL: 'https://marketpulse.example', MONGODB_URI: 'mongodb://db.example/marketpulse', JWT_SECRET: 'dev-only-insecure-replace-with-a-random-secret-of-32-plus-characters' }), /production secret/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', CLIENT_URL: 'https://marketpulse.example', MONGODB_URI: 'mongodb://db.example/marketpulse', JWT_SECRET: 'a'.repeat(48) }), /production secret/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret, JWT_ACCESS_TOKEN_TTL_SECONDS: '90000' }), /JWT_ACCESS_TOKEN_TTL_SECONDS/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret, BCRYPT_SALT_ROUNDS: '8' }), /BCRYPT_SALT_ROUNDS/);
});
