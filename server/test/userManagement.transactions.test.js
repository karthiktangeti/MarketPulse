import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import User from '../src/models/User.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const DATABASE_NAME = 'marketpulse_admin_user_integration_test';
const testUri = process.env.TEST_MONGODB_URI;
const jwtSecret = 'admin-user-mongodb-integration-secret-for-tests-only';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: jwtSecret });

function databaseName(uri) {
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error('TEST_MONGODB_URI must be a valid MongoDB URI'); }
  return decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
}
function tokenFor(user) { return issueAccessToken(user._id, { secret: jwtSecret, expiresInSeconds: 900, authVersion: user.authTokenVersion || 0 }); }
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
function waitFor(promise) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Concurrent Admin mutations did not reach the transaction guard')), 10000); })])
    .finally(() => clearTimeout(timer));
}
function hasTransactionConflict(failure) {
  return failure?.code === 112
    || failure?.hasErrorLabel?.('TransientTransactionError') === true
    || failure?.errorLabels?.includes('TransientTransactionError') === true;
}

test('last-active-Admin guard serializes concurrent demotion, deactivation, and mixed races on MongoDB', { skip: !testUri }, async () => {
  assert.equal(databaseName(testUri), DATABASE_NAME, `TEST_MONGODB_URI must target ${DATABASE_NAME}`);
  let httpServer;
  let commandFailureListener;
  const createdIds = [];
  let originalUpdateOne;
  let originalFindById;
  let barrierInstalled = false;
  let releaseBarrier;
  try {
    await mongoose.connect(testUri, { dbName: DATABASE_NAME, serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false, monitorCommands: true });
    assert.equal(mongoose.connection.name, DATABASE_NAME,
      'Connected database must be the dedicated Admin integration database before any database operation');
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok((hello.setName && (hello.isWritablePrimary || hello.ismaster)) || hello.msg === 'isdbgrid', 'MongoDB must be a replica set or sharded cluster');
    assert.ok(hello.primary || hello.isWritablePrimary || hello.ismaster, 'MongoDB primary must be available');
    assert.equal(await User.countDocuments({ role: ROLES.ADMIN, isActive: true }), 0,
      'Dedicated integration database must have no pre-existing active Admins; refusing to alter existing records');

    const mongoClient = mongoose.connection.getClient();
    const observedConflicts = [];
    commandFailureListener = (event) => {
      if (hasTransactionConflict(event.failure)) observedConflicts.push({ commandName: event.commandName, code: event.failure.code });
    };
    mongoClient.on('commandFailed', commandFailureListener);

    const app = createApp({ config, logger: { info() {}, warn() {}, error() {} } });
    httpServer = createServer(app);
    await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(0, '127.0.0.1', resolve); });
    const origin = `http://127.0.0.1:${httpServer.address().port}`;

    const scenarios = [
      { name: 'two concurrent demotions', operations: ['demote', 'demote'] },
      { name: 'two concurrent deactivations', operations: ['deactivate', 'deactivate'] },
      { name: 'mixed demotion and deactivation', operations: ['demote', 'deactivate'] },
    ];

    for (const [scenarioIndex, scenario] of scenarios.entries()) {
        const suffix = `${new mongoose.Types.ObjectId().toHexString()}-${scenarioIndex}`;
        const adminA = await User.create({ firstName: 'RaceA', lastName: 'Admin', email: `racea-${suffix}@example.test`, passwordHash: 'integration-test-hash', role: ROLES.ADMIN });
        createdIds.push(adminA._id);
        const adminB = await User.create({ firstName: 'RaceB', lastName: 'Admin', email: `raceb-${suffix}@example.test`, passwordHash: 'integration-test-hash', role: ROLES.ADMIN });
        createdIds.push(adminB._id);

        const bothAtLock = deferred();
        releaseBarrier = deferred();
        let lockCalls = 0;
        const actorSessionReads = new Map();
        const conflictsBeforeRace = observedConflicts.length;
        originalUpdateOne = User.updateOne;
        originalFindById = User.findById;

        User.findById = function trackedFindById(id, ...args) {
          const query = originalFindById.call(this, id, ...args);
          const originalSession = query.session.bind(query);
          query.session = (session) => {
            if (session && [String(adminA._id), String(adminB._id)].includes(String(id))) {
              actorSessionReads.set(String(id), (actorSessionReads.get(String(id)) || 0) + 1);
            }
            return originalSession(session);
          };
          return query;
        };
        User.updateOne = function barrierOnSharedAdminGuard(filter, update, options = {}) {
          if (update?.$inc?.adminManagementVersion === 1 && options.session && lockCalls < 2) {
            lockCalls += 1;
            if (lockCalls === 2) bothAtLock.resolve();
            return (async () => {
              await waitFor(releaseBarrier.promise);
              return originalUpdateOne.call(this, filter, update, options);
            })();
          }
          return originalUpdateOne.call(this, filter, update, options);
        };
        barrierInstalled = true;

        const mutate = (actor, target, operation) => {
          const route = operation === 'demote'
            ? { path: `/api/v1/users/${target._id}/role`, method: 'PATCH', body: { role: ROLES.SALES_MANAGER } }
            : { path: `/api/v1/users/${target._id}/deactivate`, method: 'POST' };
          return fetch(`${origin}${route.path}`, {
            method: route.method,
            headers: { authorization: `Bearer ${tokenFor(actor)}`, ...(route.body ? { 'content-type': 'application/json' } : {}) },
            ...(route.body ? { body: JSON.stringify(route.body) } : {}),
          });
        };

        const requestA = mutate(adminA, adminB, scenario.operations[0]);
        const requestB = mutate(adminB, adminA, scenario.operations[1]);
        await waitFor(bothAtLock.promise);
        releaseBarrier.resolve();
        const responses = await Promise.all([requestA, requestB]);
        assert.deepEqual(responses.map((response) => response.status).sort(), [200, 403],
          `${scenario.name}: one serialized mutation succeeds and the retried request rejects its now-unauthorized actor`);

        const remainingAdmins = await User.countDocuments({ _id: { $in: [adminA._id, adminB._id] }, role: ROLES.ADMIN, isActive: true });
        assert.equal(remainingAdmins, 1, `${scenario.name}: exactly one raced account remains active and Admin`);
        assert.ok(observedConflicts.length > conflictsBeforeRace,
          'MongoDB command monitoring must observe an actual WriteConflict or TransientTransactionError during this race');
        assert.ok([...actorSessionReads.values()].some((count) => count > 1),
          `${scenario.name}: transaction callback must retry and re-evaluate actor role after conflict`);

        User.updateOne = originalUpdateOne;
        User.findById = originalFindById;
        barrierInstalled = false;
        releaseBarrier = undefined;
        await User.deleteMany({ _id: { $in: [adminA._id, adminB._id] } });
        createdIds.splice(createdIds.findIndex((id) => String(id) === String(adminA._id)), 1);
        createdIds.splice(createdIds.findIndex((id) => String(id) === String(adminB._id)), 1);
    }
  } finally {
    if (barrierInstalled) {
      User.updateOne = originalUpdateOne;
      User.findById = originalFindById;
    }
    if (releaseBarrier) releaseBarrier.resolve();
    if (httpServer?.listening) await new Promise((resolve) => httpServer.close(resolve));
    if (mongoose.connection.readyState === 1) {
      try { if (createdIds.length) await User.deleteMany({ _id: { $in: createdIds } }); }
      finally {
        if (commandFailureListener) mongoose.connection.getClient().removeListener('commandFailed', commandFailureListener);
        await mongoose.disconnect();
      }
    } else if (mongoose.connection.readyState !== 0) {
      if (commandFailureListener) mongoose.connection.getClient().removeListener('commandFailed', commandFailureListener);
      await mongoose.disconnect();
    }
  }
});
