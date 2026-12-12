import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import test from 'node:test';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { hashPassword } from '../src/utils/password.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';
import { createUserService } from '../src/services/userService.js';

const secret = 'user-management-test-secret-long-enough-for-jwt';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const initialPassword = 'Initial temporary password 123!';
const initialHash = await hashPassword(initialPassword, 10);

function matches(user, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((branch) => matches(user, branch));
    const actual = user[key];
    if (expected instanceof RegExp) return typeof actual === 'string' && expected.test(actual);
    if (expected && typeof expected === 'object' && '$ne' in expected) return String(actual) !== String(expected.$ne);
    return String(actual) === String(expected);
  });
}

class Query {
  constructor(resolve) { this.resolve = resolve; this.sortSpec = null; this.offset = 0; this.maximum = Infinity; }
  select() { return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(value) { this.offset = value; return this; }
  limit(value) { this.maximum = value; return this; }
  lean() { return this; }
  session() { return this; }
  async exec() {
    let value = await this.resolve();
    if (Array.isArray(value) && this.sortSpec) {
      value = [...value].sort((a, b) => {
        for (const [field, direction] of Object.entries(this.sortSpec)) {
          const left = String(a[field] ?? '').toLowerCase();
          const right = String(b[field] ?? '').toLowerCase();
          if (left !== right) return left.localeCompare(right) * direction;
        }
        return 0;
      });
    }
    return Array.isArray(value) ? value.slice(this.offset, this.offset + this.maximum) : value;
  }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
}

function fakeUserModel(seed = []) {
  const users = [...seed];
  function findOneAndUpdate(filter, update) {
    return new Query(() => {
      const user = users.find((entry) => matches(entry, filter));
      if (!user) return null;
      if (update.$set) Object.assign(user, update.$set);
      if (update.$inc) for (const [key, value] of Object.entries(update.$inc)) user[key] = (user[key] || 0) + value;
      user.updatedAt = new Date();
      return user;
    });
  }
  const model = {
    users,
    findById(id) { return new Query(() => users.find((u) => String(u._id) === String(id)) || null); },
    findOne(filter) { return new Query(() => users.find((u) => matches(u, filter)) || null); },
    find(filter) { return new Query(() => users.filter((u) => matches(u, filter))); },
    countDocuments(filter) { return new Query(() => users.filter((u) => matches(u, filter)).length); },
    create: async (input) => {
      if (users.some((u) => u.email === input.email)) throw Object.assign(new Error('duplicate'), { code: 11000 });
      const user = { _id: new mongoose.Types.ObjectId(), isActive: true, authTokenVersion: 0, mustChangePassword: false, adminManagementVersion: 0, createdAt: new Date(), updatedAt: new Date(), ...input };
      users.push(user);
      return user;
    },
    async updateOne(filter, update) {
      const user = users.find((entry) => matches(entry, filter));
      if (!user) return { matchedCount: 0 };
      if (update.$inc) for (const [key, value] of Object.entries(update.$inc)) user[key] = (user[key] || 0) + value;
      return { matchedCount: 1 };
    },
    findOneAndUpdate,
  };
  return model;
}

function fakeSession() {
  return { async withTransaction(callback) { await callback(); }, async endSession() {} };
}

function makeUser(role, overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(), firstName: role.split(' ')[0], lastName: 'Tester',
    email: `${role.toLowerCase().replaceAll(' ', '.')}@example.test`, passwordHash: initialHash,
    role, isActive: true, authTokenVersion: 0, mustChangePassword: false, adminManagementVersion: 0,
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

function tokenFor(user) {
  return issueAccessToken(user._id, { secret, expiresInSeconds: 900, authVersion: user.authTokenVersion || 0 });
}

async function withServer(users, callback) {
  const UserModel = fakeUserModel(users);
  const app = createApp({
    config,
    logger: { info() {}, warn() {}, error() {} },
    authDependencies: { UserModel },
    userDependencies: { UserModel, startSession: async () => fakeSession(), passwordHasher: (value) => hashPassword(value, 10) },
  });
  const server = createServer(app);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try { await callback(origin, users, UserModel); }
  finally { if (server.listening) await new Promise((resolve) => server.close(resolve)); }
}

async function request(origin, path, token, { method = 'GET', body, headers = {} } = {}) {
  return fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('user management requires authentication and denies all non-Admin roles', async () => {
  const users = Object.values(ROLES).map((role) => makeUser(role));
  await withServer(users, async (origin) => {
    assert.equal((await request(origin, '/users')).status, 401);
    for (const user of users.filter((entry) => entry.role !== ROLES.ADMIN)) {
      for (const [method, path, body] of [
        ['GET', '/users'],
        ['POST', '/users', { firstName: 'New', lastName: 'User', email: 'new@example.test', role: ROLES.SALES_REPRESENTATIVE, temporaryPassword: 'Long enough temp password 123!' }],
        ['GET', `/users/${users[0]._id}`],
        ['PATCH', `/users/${users[0]._id}`, { firstName: 'Other' }],
        ['PATCH', `/users/${users[0]._id}/role`, { role: ROLES.SALES_MANAGER }],
        ['POST', `/users/${users[0]._id}/deactivate`],
        ['POST', `/users/${users[0]._id}/reactivate`],
        ['POST', `/users/${users[0]._id}/password-reset`, { temporaryPassword: 'Long enough temp password 123!' }],
      ]) {
        assert.equal((await request(origin, path, tokenFor(user), { method, body })).status, 403, `${user.role} ${method} ${path}`);
      }
    }
  });
});

test('Admin creates users with fixed roles, normalized unique email, a password hash, and a safe DTO', async () => {
  const admin = makeUser(ROLES.ADMIN);
  await withServer([admin], async (origin, _users, UserModel) => {
    const created = await request(origin, '/users', tokenFor(admin), { method: 'POST', body: {
      firstName: '  Grace ', lastName: ' Hopper ', email: ' GRACE@EXAMPLE.TEST ', role: ROLES.SALES_REPRESENTATIVE,
      temporaryPassword: 'Strong temporary password 123!',
    } });
    assert.equal(created.status, 201);
    const payload = await created.json();
    assert.deepEqual(Object.keys(payload.data.user).sort(), ['createdAt', 'email', 'firstName', 'id', 'isActive', 'lastName', 'role', 'updatedAt']);
    assert.equal(payload.data.user.email, 'grace@example.test');
    assert.equal(JSON.stringify(payload).includes('passwordHash'), false);
    assert.equal(JSON.stringify(payload).includes('authTokenVersion'), false);
    const user = UserModel.users.find((entry) => entry.email === 'grace@example.test');
    assert.notEqual(user.passwordHash, 'Strong temporary password 123!');
    assert.equal(user.mustChangePassword, true);
    assert.equal(user.role, ROLES.SALES_REPRESENTATIVE);

    const invalidRole = await request(origin, '/users', tokenFor(admin), { method: 'POST', body: {
      firstName: 'Invalid', lastName: 'Role', email: 'invalid@example.test', role: 'Owner', temporaryPassword: 'Strong temporary password 123!',
    } });
    assert.equal(invalidRole.status, 400);
    const duplicate = await request(origin, '/users', tokenFor(admin), { method: 'POST', body: {
      firstName: 'Duplicate', lastName: 'Email', email: 'grace@example.test', role: ROLES.ADMIN, temporaryPassword: 'Strong temporary password 123!',
    } });
    assert.equal(duplicate.status, 409);
  });
});

test('Admin user listing supports bounded pagination, literal search, role/status filters, and safe details', async () => {
  const admin = makeUser(ROLES.ADMIN, { firstName: 'Morgan', lastName: 'Admin' });
  const users = [admin,
    makeUser(ROLES.SALES_MANAGER, { firstName: 'Alice', lastName: 'Ng', email: 'alice.ng@example.test' }),
    makeUser(ROLES.SALES_REPRESENTATIVE, { firstName: 'Alicia', lastName: 'Ray', email: 'alicia.ray@example.test' }),
    makeUser(ROLES.MARKETING_MANAGER, { firstName: 'Literal [', lastName: 'Pattern', email: 'literal@example.test', isActive: false }),
  ];
  await withServer(users, async (origin) => {
    const page = await request(origin, '/users?search=ali&page=1&limit=1', tokenFor(admin));
    const first = await page.json();
    assert.equal(first.data.items.length, 1);
    assert.deepEqual(first.data.pagination, { page: 1, limit: 1, totalItems: 2, totalPages: 2 });
    const literal = await request(origin, '/users?search=%5B', tokenFor(admin));
    assert.equal((await literal.json()).data.pagination.totalItems, 1);
    const filtered = await request(origin, '/users?role=Marketing%20Manager&status=inactive', tokenFor(admin));
    assert.equal((await filtered.json()).data.items[0].email, 'literal@example.test');
    assert.equal((await request(origin, '/users?limit=101', tokenFor(admin))).status, 400);
    assert.equal((await request(origin, '/users/not-an-id', tokenFor(admin))).status, 400);
    const detail = await request(origin, `/users/${users[1]._id}`, tokenFor(admin));
    const detailJson = await detail.json();
    assert.equal(detail.status, 200);
    assert.equal(JSON.stringify(detailJson).includes('passwordHash'), false);
    assert.equal(JSON.stringify(detailJson).includes('authTokenVersion'), false);
  });
});

test('profile, role, activation, and reset operations invalidate sessions and enforce Admin invariants', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const secondAdmin = makeUser(ROLES.ADMIN);
  const target = makeUser(ROLES.SALES_REPRESENTATIVE);
  await withServer([admin, secondAdmin, target], async (origin, users) => {
    const oldTargetToken = tokenFor(target);
    const update = await request(origin, `/users/${target._id}`, tokenFor(admin), { method: 'PATCH', body: { firstName: 'Updated' } });
    assert.equal((await update.json()).data.user.firstName, 'Updated');
    const promoted = await request(origin, `/users/${target._id}/role`, tokenFor(admin), { method: 'PATCH', body: { role: ROLES.SALES_MANAGER } });
    assert.equal((await promoted.json()).data.user.role, ROLES.SALES_MANAGER);
    assert.equal((await request(origin, '/_test/auth/authenticated', oldTargetToken)).status, 401);

    const currentTargetToken = tokenFor(target);
    assert.equal((await request(origin, `/users/${target._id}/deactivate`, tokenFor(admin), { method: 'POST' })).status, 200);
    assert.equal((await request(origin, '/_test/auth/authenticated', currentTargetToken)).status, 401);
    assert.equal((await request(origin, `/users/${target._id}/reactivate`, tokenFor(admin), { method: 'POST' })).status, 200);

    const reset = await request(origin, `/users/${target._id}/password-reset`, tokenFor(admin), { method: 'POST', body: { temporaryPassword: 'Reset temporary password 123!' } });
    assert.equal(reset.status, 200);
    assert.equal(JSON.stringify(await reset.json()).includes('temporaryPassword'), false);
    assert.equal(users.find((u) => String(u._id) === String(target._id)).mustChangePassword, true);
    const demoteAdmin = await request(origin, `/users/${secondAdmin._id}/role`, tokenFor(admin), { method: 'PATCH', body: { role: ROLES.SALES_MANAGER } });
    assert.equal(demoteAdmin.status, 200);
    const staleAdminRole = await request(origin, `/users/${admin._id}/role`, tokenFor(secondAdmin), { method: 'PATCH', body: { role: ROLES.SALES_MANAGER } });
    // A role change is reflected by the next request because authentication reloads the current DB role.
    assert.equal(staleAdminRole.status, 403);
    assert.equal((await request(origin, `/users/${admin._id}/deactivate`, tokenFor(admin), { method: 'POST' })).status, 409);
    assert.equal((await request(origin, `/users/${admin._id}/role`, tokenFor(admin), { method: 'PATCH', body: { role: ROLES.SALES_MANAGER } })).status, 409);
  });
});

test('password-reset accounts are restricted until CSRF-protected password change, then must reauthenticate', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const user = makeUser(ROLES.SALES_REPRESENTATIVE, { mustChangePassword: true });
  await withServer([admin, user], async (origin) => {
    const login = await request(origin, '/auth/login', null, { method: 'POST', body: { email: user.email, password: initialPassword } });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.equal(loginBody.data.passwordChangeRequired, true);
    assert.equal(JSON.stringify(loginBody).includes('mustChangePassword'), false);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const token = cookie.slice('marketpulse_workspace_session='.length);
    const sessionResponse = await request(origin, '/auth/me', token);
    const sessionBody = await sessionResponse.json();
    assert.equal(sessionResponse.status, 200);
    assert.equal(sessionBody.data.passwordChangeRequired, true);
    assert.equal(JSON.stringify(sessionBody).includes('mustChangePassword'), false);
    assert.equal((await request(origin, '/users', token)).status, 403);
    const missingCsrf = await fetch(`${origin}/api/v1/auth/password`, { method: 'POST', headers: { cookie: login.headers.get('set-cookie').split(';', 1)[0], 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: initialPassword, newPassword: 'Changed password 123! Good' }) });
    assert.equal(missingCsrf.status, 403);
    const changed = await fetch(`${origin}/api/v1/auth/password`, { method: 'POST', headers: { cookie, 'x-csrf-token': loginBody.data.csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: initialPassword, newPassword: 'Changed password 123! Good' }) });
    assert.equal(changed.status, 200);
    assert.deepEqual((await changed.json()).data, { passwordChanged: true, reauthenticationRequired: true });
    assert.equal((await request(origin, '/_test/auth/authenticated', token)).status, 401);
    const relogin = await request(origin, '/auth/login', null, { method: 'POST', body: { email: user.email, password: 'Changed password 123! Good' } });
    assert.equal(relogin.status, 200);
    const restored = await relogin.json();
    assert.equal(restored.data.passwordChangeRequired, false);
    assert.equal(JSON.stringify(restored).includes('mustChangePassword'), false);
  });
});

test('eligible representative directory remains manager-accessible with its existing restricted result', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  await withServer([admin, manager, rep], async (origin) => {
    const response = await request(origin, '/users/eligible-sales-representatives', tokenFor(manager));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data.items.map(({ firstName, lastName }) => ({ firstName, lastName })), [{ firstName: rep.firstName, lastName: rep.lastName }]);
    assert.equal(JSON.stringify(body).includes('email'), false);
  });
});

test('user creation and email updates fail closed for missing or incorrectly configured unique email indexes', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const target = makeUser(ROLES.SALES_REPRESENTATIVE);
  const invalidIndexes = [
    [{ name: '_id_', key: { _id: 1 }, unique: true }],
    [{ name: 'email_1', key: { email: 1 }, unique: false }],
    [{ name: 'email_1_role_1', key: { email: 1, role: 1 }, unique: true }],
    [{ name: 'email_1', key: { email: 1 }, unique: true, sparse: true }],
    [{ name: 'email_1', key: { email: 1 }, unique: true, partialFilterExpression: { isActive: true } }],
  ];
  for (const indexes of invalidIndexes) {
    const model = fakeUserModel([admin, target]);
    model.collection = { async indexes() { return indexes; } };
    const service = createUserService({ UserModel: model, passwordHasher: async () => 'test-hash' });
    await assert.rejects(service.createUser({
      firstName: 'New', lastName: 'Person', email: 'new@example.test', role: ROLES.SALES_REPRESENTATIVE,
      temporaryPassword: 'Strong temporary password 123!',
    }), (error) => error.statusCode === 503 && error.code === 'EMAIL_UNIQUENESS_UNAVAILABLE');
    await assert.rejects(service.updateUser(target._id, { email: 'updated@example.test' }),
      (error) => error.statusCode === 503 && error.code === 'EMAIL_UNIQUENESS_UNAVAILABLE');
    assert.equal(model.users.length, 2);
    assert.notEqual(model.users[1].email, 'updated@example.test');
  }

  const validModel = fakeUserModel([admin, target]);
  validModel.collection = { async indexes() { return [{ name: 'email_1', key: { email: 1 }, unique: true, sparse: false }]; } };
  const validService = createUserService({ UserModel: validModel, passwordHasher: async () => 'test-hash' });
  const updated = await validService.updateUser(target._id, { email: 'updated@example.test' });
  assert.equal(updated.email, 'updated@example.test');
});
