import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import Company from '../src/models/Company.js';
import Contact from '../src/models/Contact.js';
import User from '../src/models/User.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const TEST_DATABASE_NAME = 'marketpulse_phase7_integration_test';
const testUri = process.env.TEST_MONGODB_URI;
const jwtSecret = 'phase7-mongodb-integration-secret-for-tests-only';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: jwtSecret });
const quietLogger = { info() {}, warn() {}, error() {} };

function databaseNameFromUri(uri) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('TEST_MONGODB_URI must be a valid MongoDB URI');
  }
  return decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
}

function tokenFor(user) {
  return issueAccessToken(user._id, { secret: jwtSecret, expiresInSeconds: 900 });
}

async function startHttpServer() {
  const server = createServer(createApp({ config, logger: quietLogger }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    origin: `http://127.0.0.1:${server.address().port}`,
  };
}

async function api(origin, path, token, { method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function watchSessionReads(Model, methods, counts) {
  const restorers = methods.map((method) => {
    const original = Model[method];
    Model[method] = function observedQuery(...args) {
      const query = original.apply(this, args);
      const originalExec = query.exec.bind(query);
      query.exec = async function observedExec(...execArgs) {
        const session = this.getOptions?.().session;
        if (session) {
          counts[method] = (counts[method] || 0) + 1;
          counts.sessions ??= [];
          counts.sessions.push(session);
        }
        return originalExec(...execArgs);
      };
      return query;
    };
    return () => { Model[method] = original; };
  });
  return () => restorers.reverse().forEach((restore) => restore());
}

async function waitForSignal(promise, milliseconds = 10000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Contact write did not reach Company guard')), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function coordinateGuardWithCompanyChange(companyId, change) {
  const reached = deferred();
  const release = deferred();
  const originalUpdateOne = Company.updateOne;
  let blocked = false;
  const guardErrors = [];
  let guardSession;

  Company.updateOne = function coordinatedUpdate(filter, update, options = {}) {
    const isContactGuard = String(filter?._id) === String(companyId)
      && update?.$inc?.__v === 1;
    if (!isContactGuard || blocked) return originalUpdateOne.call(this, filter, update, options);
    blocked = true;
    guardSession = options.session;
    reached.resolve();
    return (async () => {
      await release.promise;
      try {
        return await originalUpdateOne.call(this, filter, update, options);
      } catch (error) {
        guardErrors.push(error);
        throw error;
      }
    })();
  };

  return {
    reached: reached.promise,
    release: release.resolve,
    guardErrors,
    get guardSession() { return guardSession; },
    restore() { Company.updateOne = originalUpdateOne; },
    async makeCompanyChange(origin, companyId, token) {
      return change(origin, companyId, token);
    },
  };
}

test('Contact write coordination against a real MongoDB replica set', { skip: !testUri }, async (t) => {
  assert.equal(databaseNameFromUri(testUri), TEST_DATABASE_NAME,
    `TEST_MONGODB_URI must target the dedicated ${TEST_DATABASE_NAME} database`);

  const created = { users: [], companies: [] };
  let http;
  let probeId;
  try {
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName || hello.msg === 'isdbgrid', 'MongoDB must be a replica set or sharded cluster');
    const buildInfo = await mongoose.connection.db.admin().command({ buildInfo: 1 });
    t.diagnostic(`MongoDB ${buildInfo.version}; topology=${hello.msg === 'isdbgrid' ? 'sharded' : `replicaSet:${hello.setName}`}`);

    // Prove transaction support before creating application fixtures.
    const probeCollection = mongoose.connection.db.collection('phase7_transaction_probes');
    probeId = new mongoose.Types.ObjectId();
    const probeSession = await mongoose.connection.startSession();
    try {
      await probeSession.withTransaction(async () => {
        await probeCollection.insertOne({ _id: probeId, marker: 'transaction-capability-probe' }, { session: probeSession });
        assert.ok(await probeCollection.findOne({ _id: probeId }, { session: probeSession }));
      });
    } finally {
      await probeSession.endSession();
      await probeCollection.deleteOne({ _id: probeId });
    }

    http = await startHttpServer();

    async function makeFixture({ withContact = false } = {}) {
      const suffix = new mongoose.Types.ObjectId().toHexString();
      const manager = await User.create({
        firstName: 'Phase7', lastName: 'Manager', email: `manager-${suffix}@example.test`,
        passwordHash: 'not-used-by-bearer-test', role: ROLES.SALES_MANAGER, isActive: true,
      });
      created.users.push(manager._id);
      const rep = await User.create({
        firstName: 'Phase7', lastName: 'Representative', email: `rep-${suffix}@example.test`,
        passwordHash: 'not-used-by-bearer-test', role: ROLES.SALES_REPRESENTATIVE, isActive: true,
      });
      created.users.push(rep._id);
      const otherRep = await User.create({
        firstName: 'Phase7', lastName: 'Other', email: `other-${suffix}@example.test`,
        passwordHash: 'not-used-by-bearer-test', role: ROLES.SALES_REPRESENTATIVE, isActive: true,
      });
      created.users.push(otherRep._id);
      const company = await Company.create({
        name: `Phase 7 transaction ${suffix}`,
        assignedTo: rep._id,
        createdBy: manager._id,
      });
      created.companies.push(company._id);
      let contact = null;
      if (withContact) {
        contact = await Contact.create({
          firstName: 'Before', lastName: 'Update', companyId: company._id, createdBy: manager._id,
        });
      }
      return {
        suffix, manager, rep, otherRep, company, contact,
        managerToken: tokenFor(manager), repToken: tokenFor(rep),
      };
    }

    async function runRace({ operation, change }) {
      const fixture = await makeFixture({ withContact: operation === 'update' });
      const counts = {};
      const restoreReads = watchSessionReads(Company, ['findOne', 'distinct'], counts);
      const barrier = coordinateGuardWithCompanyChange(
        fixture.company._id,
        async (origin, companyId, token) => {
          if (change === 'reassignment') {
            return api(origin, `/companies/${companyId}/assignment`, token, {
              method: 'PATCH', body: { assignedTo: String(fixture.otherRep._id) },
            });
          }
          return api(origin, `/companies/${companyId}/archive`, token, { method: 'POST', body: {} });
        },
      );

      try {
        const contactRequest = operation === 'create'
          ? api(http.origin, '/contacts', fixture.repToken, {
            method: 'POST', body: {
              firstName: 'Race', lastName: 'Create', companyId: String(fixture.company._id),
            },
          })
          : api(http.origin, `/contacts/${fixture.contact._id}`, fixture.repToken, {
            method: 'PATCH', body: { firstName: 'Unauthorized update' },
          });

        await waitForSignal(barrier.reached);
        const companyChange = await barrier.makeCompanyChange(http.origin, fixture.company._id, fixture.managerToken);
        assert.equal(companyChange.response.status, 200, `${change} Company operation must commit first`);
        barrier.release();

        const outcome = await contactRequest;
        assert.equal(outcome.response.status, 404, `${operation}/${change} must deny after authorization changes`);
        assert.equal(outcome.payload.success, false);
        assert.ok((counts.findOne || 0) + (counts.distinct || 0) >= 2,
          'The transaction callback must rerun and query Company authorization again');
        assert.ok(barrier.guardErrors.some((error) => error.hasErrorLabel?.('TransientTransactionError')
          || error.code === 112 || error.codeName === 'WriteConflict'),
        'MongoDB must report a real transient transaction/write conflict');

        const persistedCompany = await Company.findById(fixture.company._id).lean();
        assert.equal(persistedCompany.__v, fixture.company.__v,
          'The aborted guard increment must not commit with the competing Company change');
        if (change === 'reassignment') assert.equal(String(persistedCompany.assignedTo), String(fixture.otherRep._id));
        else assert.equal(persistedCompany.isArchived, true);

        if (operation === 'create') {
          assert.equal(await Contact.countDocuments({ companyId: fixture.company._id }), 0,
            'Unauthorized Contact creation must not commit');
        } else {
          const persistedContact = await Contact.findById(fixture.contact._id).lean();
          assert.equal(persistedContact.firstName, 'Before');
          assert.equal(String(persistedContact.companyId), String(fixture.company._id));
        }
        return {
          conflict: barrier.guardErrors.map((error) => ({
            code: error.code,
            codeName: error.codeName,
            labels: error.errorLabels,
          })),
          authorizationScopeQueries: {
            companyFindOne: counts.findOne || 0,
            companyDistinct: counts.distinct || 0,
          },
        };
      } finally {
        barrier.release();
        barrier.restore();
        restoreReads();
      }
    }

    await t.test('reassignment conflicts with Contact creation and retry denies the new owner', async (caseTest) => {
      caseTest.diagnostic(JSON.stringify(await runRace({ operation: 'create', change: 'reassignment' })));
    });
    await t.test('archive conflicts with Contact creation and retry denies the archived Company', async (caseTest) => {
      caseTest.diagnostic(JSON.stringify(await runRace({ operation: 'create', change: 'archive' })));
    });
    await t.test('reassignment conflicts with Contact update and retry preserves the Contact', async (caseTest) => {
      caseTest.diagnostic(JSON.stringify(await runRace({ operation: 'update', change: 'reassignment' })));
    });
    await t.test('archive conflicts with Contact update and retry preserves the Contact', async (caseTest) => {
      caseTest.diagnostic(JSON.stringify(await runRace({ operation: 'update', change: 'archive' })));
    });

    await t.test('valid create and update commit Company guard and Contact writes on one session', async () => {
      const fixture = await makeFixture({ withContact: true });
      let companyGuardSession;
      let contactCreateSession;
      let contactUpdateSession;
      const originalCompanyUpdate = Company.updateOne;
      const originalContactCreate = Contact.create;
      const originalContactUpdate = Contact.findOneAndUpdate;
      const createReadSessions = {};
      const restoreCreateReadWatch = watchSessionReads(Company, ['findOne'], createReadSessions);
      let restoreUpdateReadWatch = () => {};
      let restoreContactReadWatch = () => {};
      Company.updateOne = function captureCompanyGuard(filter, update, options = {}) {
        if (String(filter?._id) === String(fixture.company._id) && update?.$inc?.__v === 1) {
          companyGuardSession = options.session;
        }
        return originalCompanyUpdate.call(this, filter, update, options);
      };
      Contact.create = function captureContactCreate(documents, options = {}) {
        contactCreateSession = options.session;
        return originalContactCreate.call(this, documents, options);
      };
      Contact.findOneAndUpdate = function captureContactUpdate(filter, update, options = {}) {
        contactUpdateSession = options.session;
        return originalContactUpdate.call(this, filter, update, options);
      };
      try {
        const beforeCreateVersion = (await Company.findById(fixture.company._id).lean()).__v;
        const created = await api(http.origin, '/contacts', fixture.repToken, {
          method: 'POST', body: {
            firstName: 'Committed', lastName: 'Create', companyId: String(fixture.company._id),
          },
        });
        assert.equal(created.response.status, 201);
        const newContactId = created.payload.data.contact.id;
        const afterCreateVersion = (await Company.findById(fixture.company._id).lean()).__v;
        assert.equal(afterCreateVersion, beforeCreateVersion + 1);
        assert.equal(companyGuardSession, contactCreateSession);
        assert.ok(createReadSessions.sessions.length > 0);
        assert.ok(createReadSessions.sessions.every((session) => session === companyGuardSession));
        assert.ok(await Contact.findById(newContactId));

        const beforeUpdateVersion = afterCreateVersion;
        restoreCreateReadWatch();
        const updateReadSessions = {};
        restoreUpdateReadWatch = watchSessionReads(Company, ['distinct', 'findOne'], updateReadSessions);
        const contactReadSessions = {};
        restoreContactReadWatch = watchSessionReads(Contact, ['findOne'], contactReadSessions);
        const updated = await api(http.origin, `/contacts/${fixture.contact._id}`, fixture.repToken, {
          method: 'PATCH', body: { firstName: 'Committed update' },
        });
        assert.equal(updated.response.status, 200);
        assert.equal(companyGuardSession, contactUpdateSession);
        assert.ok(updateReadSessions.sessions.length > 0);
        assert.ok(updateReadSessions.sessions.every((session) => session === companyGuardSession));
        assert.ok(contactReadSessions.sessions.length > 0);
        assert.ok(contactReadSessions.sessions.every((session) => session === companyGuardSession));
        const afterUpdateVersion = (await Company.findById(fixture.company._id).lean()).__v;
        assert.equal(afterUpdateVersion, beforeUpdateVersion + 1);
        const persistedContact = await Contact.findById(fixture.contact._id).lean();
        assert.equal(persistedContact.firstName, 'Committed update');
        assert.equal(String(persistedContact.companyId), String(fixture.company._id));
      } finally {
        restoreCreateReadWatch();
        restoreUpdateReadWatch();
        restoreContactReadWatch();
        Company.updateOne = originalCompanyUpdate;
        Contact.create = originalContactCreate;
        Contact.findOneAndUpdate = originalContactUpdate;
      }
    });

    await t.test('valid Contact commit followed by reassignment is a valid serialized order', async () => {
      const fixture = await makeFixture();
      const created = await api(http.origin, '/contacts', fixture.repToken, {
        method: 'POST', body: {
          firstName: 'Serialized', lastName: 'Order', companyId: String(fixture.company._id),
        },
      });
      assert.equal(created.response.status, 201);
      const changed = await api(http.origin, `/companies/${fixture.company._id}/assignment`, fixture.managerToken, {
        method: 'PATCH', body: { assignedTo: String(fixture.otherRep._id) },
      });
      assert.equal(changed.response.status, 200);
      assert.ok(await Contact.findOne({ _id: created.payload.data.contact.id, companyId: fixture.company._id }));
    });

    await t.test('real inaccessible and missing Contact IDs share 404 behavior', async () => {
      const fixture = await makeFixture({ withContact: true });
      const other = await makeFixture();
      const otherContact = await Contact.create({
        firstName: 'Other', lastName: 'Owner', companyId: other.company._id, createdBy: other.manager._id,
      });
      const outOfScope = await api(http.origin, `/contacts/${otherContact._id}`, fixture.repToken);
      const missing = await api(http.origin, `/contacts/${new mongoose.Types.ObjectId()}`, fixture.repToken);
      assert.equal(outOfScope.response.status, 404);
      assert.deepEqual(outOfScope.payload, missing.payload);
      const outOfScopeUpdate = await api(http.origin, `/contacts/${otherContact._id}`, fixture.repToken, {
        method: 'PATCH', body: { firstName: 'Denied' },
      });
      assert.equal(outOfScopeUpdate.response.status, 404);
      const missingUpdate = await api(http.origin, `/contacts/${new mongoose.Types.ObjectId()}`, fixture.repToken, {
        method: 'PATCH', body: { firstName: 'Denied' },
      });
      assert.deepEqual(outOfScopeUpdate.payload, missingUpdate.payload);
    });

    await t.test('guard failure before Contact write aborts Company version increment', async () => {
      const fixture = await makeFixture();
      const before = (await Company.findById(fixture.company._id).lean()).__v;
      const originalCreate = Contact.create;
      Contact.create = async () => { throw new Error('injected failure before Contact write'); };
      try {
        const failed = await api(http.origin, '/contacts', fixture.repToken, {
          method: 'POST', body: { firstName: 'No', lastName: 'Commit', companyId: String(fixture.company._id) },
        });
        assert.equal(failed.response.status, 500);
        assert.equal(await Contact.countDocuments({ companyId: fixture.company._id }), 0);
        assert.equal((await Company.findById(fixture.company._id).lean()).__v, before);
      } finally {
        Contact.create = originalCreate;
      }
    });

    await t.test('failure after Contact insert aborts both transaction writes', async () => {
      const fixture = await makeFixture();
      const before = (await Company.findById(fixture.company._id).lean()).__v;
      const originalCreate = Contact.create;
      Contact.create = async function insertThenFail(documents, options) {
        await originalCreate.call(this, documents, options);
        throw new Error('injected failure after staged Contact insert');
      };
      try {
        const failed = await api(http.origin, '/contacts', fixture.repToken, {
          method: 'POST', body: { firstName: 'No', lastName: 'Commit', companyId: String(fixture.company._id) },
        });
        assert.equal(failed.response.status, 500);
        assert.equal(await Contact.countDocuments({ companyId: fixture.company._id }), 0);
        assert.equal((await Company.findById(fixture.company._id).lean()).__v, before);
      } finally {
        Contact.create = originalCreate;
      }
    });

    await t.test('failure after Contact update aborts both transaction writes', async () => {
      const fixture = await makeFixture({ withContact: true });
      const before = (await Company.findById(fixture.company._id).lean()).__v;
      const originalUpdate = Contact.findOneAndUpdate;
      Contact.findOneAndUpdate = async function updateThenFail(filter, update, options) {
        await originalUpdate.call(this, filter, update, options);
        throw new Error('injected failure after staged Contact update');
      };
      try {
        const failed = await api(http.origin, `/contacts/${fixture.contact._id}`, fixture.repToken, {
          method: 'PATCH', body: { firstName: 'No commit' },
        });
        assert.equal(failed.response.status, 500);
        const persisted = await Contact.findById(fixture.contact._id).lean();
        assert.equal(persisted.firstName, 'Before');
        assert.equal(String(persisted.companyId), String(fixture.company._id));
        assert.equal((await Company.findById(fixture.company._id).lean()).__v, before);
      } finally {
        Contact.findOneAndUpdate = originalUpdate;
      }
    });
  } finally {
    if (http?.server.listening) await new Promise((resolve) => http.server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      if (created.companies.length) await Contact.deleteMany({ companyId: { $in: created.companies } });
      if (created.companies.length) await Company.deleteMany({ _id: { $in: created.companies } });
      if (created.users.length) await User.deleteMany({ _id: { $in: created.users } });
      await mongoose.disconnect();
    }
  }
});
