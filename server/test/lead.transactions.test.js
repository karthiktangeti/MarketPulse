import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import Company from '../src/models/Company.js';
import Contact from '../src/models/Contact.js';
import Lead from '../src/models/Lead.js';
import User from '../src/models/User.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const DATABASE_NAME = 'marketpulse_phase7_lead_integration_test';
const testUri = process.env.TEST_MONGODB_URI;
const jwtSecret = 'phase7-lead-mongodb-integration-secret-for-tests-only';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: jwtSecret });
const logger = { info() {}, warn() {}, error() {} };

function getDatabaseName(uri) {
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error('TEST_MONGODB_URI must be a valid MongoDB URI'); }
  return decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
}
function tokenFor(user) { return issueAccessToken(user._id, { secret: jwtSecret, expiresInSeconds: 900 }); }
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
async function waitFor(promise, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Lead write did not reach Company guard')), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

async function startHttp() {
  const server = createServer(createApp({ config, logger }));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}
async function api(origin, path, token, { method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

function blockNextCompanyGuard(companyId) {
  const reached = deferred();
  const release = deferred();
  const original = Company.updateOne;
  let blocked = false;
  const errors = [];
  Company.updateOne = function blockedGuard(filter, update, options = {}) {
    const guard = String(filter?._id) === String(companyId) && update?.$inc?.__v === 1;
    if (!guard || blocked) return original.call(this, filter, update, options);
    blocked = true;
    reached.resolve();
    return (async () => {
      await release.promise;
      try { return await original.call(this, filter, update, options); }
      catch (error) { errors.push(error); throw error; }
    })();
  };
  return {
    reached: reached.promise,
    release: release.resolve,
    errors,
    restore() { Company.updateOne = original; },
  };
}

test('Lead transactions and atomic note limits on a real MongoDB replica set', { skip: !testUri }, async (t) => {
  assert.equal(getDatabaseName(testUri), DATABASE_NAME,
    `TEST_MONGODB_URI must target the dedicated ${DATABASE_NAME} database`);
  const created = { users: [], companies: [], contacts: [], leads: [] };
  let http;
  let probeId;
  try {
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName || hello.msg === 'isdbgrid', 'MongoDB must be a replica set or sharded cluster');
    const buildInfo = await mongoose.connection.db.admin().command({ buildInfo: 1 });
    t.diagnostic(`MongoDB ${buildInfo.version}; topology=${hello.msg === 'isdbgrid' ? 'sharded' : `replicaSet:${hello.setName}`}`);
    const probeCollection = mongoose.connection.db.collection('phase7_lead_transaction_probes');
    probeId = new mongoose.Types.ObjectId();
    const probe = await mongoose.connection.startSession();
    try {
      await probe.withTransaction(async () => {
        await probeCollection.insertOne({ _id: probeId, purpose: 'transaction preflight' }, { session: probe });
        assert.ok(await probeCollection.findOne({ _id: probeId }, { session: probe }));
      });
    } finally {
      try { await probe.endSession(); }
      finally { await probeCollection.deleteOne({ _id: probeId }); }
    }
    http = await startHttp();

    async function fixture({ withLead = false, noteCount = 0 } = {}) {
      const suffix = new mongoose.Types.ObjectId().toHexString();
      const manager = await User.create({ firstName: 'Phase7', lastName: 'Manager', email: `mgr-${suffix}@example.test`, passwordHash: 'test-only-hash', role: ROLES.SALES_MANAGER, isActive: true });
      created.users.push(manager._id);
      const rep = await User.create({ firstName: 'Phase7', lastName: 'Rep', email: `rep-${suffix}@example.test`, passwordHash: 'test-only-hash', role: ROLES.SALES_REPRESENTATIVE, isActive: true });
      created.users.push(rep._id);
      const secondRep = await User.create({ firstName: 'Phase7', lastName: 'Second', email: `second-${suffix}@example.test`, passwordHash: 'test-only-hash', role: ROLES.SALES_REPRESENTATIVE, isActive: true });
      created.users.push(secondRep._id);
      const company = await Company.create({ name: `Phase 7 Lead transaction ${suffix}`, assignedTo: rep._id, createdBy: manager._id });
      created.companies.push(company._id);
      let contact;
      if (withLead) {
        contact = await Contact.create({ firstName: 'Phase', lastName: 'Contact', companyId: company._id, createdBy: manager._id });
        created.contacts.push(contact._id);
      }
      let lead;
      if (withLead || noteCount) {
        const notes = Array.from({ length: noteCount }, (_, index) => ({ text: `Existing ${index}`, author: manager._id, createdAt: new Date() }));
        [lead] = await Lead.create([{
          title: `Lead ${suffix}`, companyId: company._id, ...(contact ? { contactId: contact._id } : {}),
          assignedTo: rep._id, status: 'New', createdBy: manager._id, notes,
        }]);
        created.leads.push(lead._id);
      }
      return { manager, rep, secondRep, company, contact, lead, managerToken: tokenFor(manager), repToken: tokenFor(rep) };
    }

    async function race({ operation, companyChange }) {
      const f = await fixture({ withLead: operation !== 'create' });
      const barrier = blockNextCompanyGuard(f.company._id);
      try {
        const operationPath = operation === 'notes' ? '/notes' : operation === 'assignment' ? '/assignment' : '';
        const requestPath = operation === 'create' ? '/leads' : `/leads/${f.lead._id}${operationPath}`;
        const body = operation === 'create'
          ? { title: 'Race lead', companyId: String(f.company._id), status: 'New' }
          : operation === 'update' ? { title: 'Unauthorized title' }
            : operation === 'notes' ? { text: 'Unauthorized note' } : { assignedTo: String(f.secondRep._id) };
        const leadRequest = api(http.origin, requestPath, operation === 'assignment' ? f.managerToken : f.repToken, {
          method: operation === 'create' ? 'POST' : operation === 'notes' ? 'POST' : 'PATCH', body,
        });
        await waitFor(barrier.reached);
        let companyResult;
        if (companyChange === 'reassignment') {
          companyResult = await api(http.origin, `/companies/${f.company._id}/assignment`, f.managerToken, {
            method: 'PATCH', body: { assignedTo: String(f.secondRep._id) },
          });
        } else {
          companyResult = await api(http.origin, `/companies/${f.company._id}/archive`, f.managerToken, { method: 'POST', body: {} });
        }
        assert.equal(companyResult.response.status, 200);
        barrier.release();
        const result = await leadRequest;
        if (operation === 'create' && result.payload?.data?.lead?.id) {
          created.leads.push(new mongoose.Types.ObjectId(result.payload.data.lead.id));
        }
        if (operation === 'assignment' && companyChange === 'reassignment') {
          assert.equal(result.response.status, 200, 'Manager assignment remains authorized after Company reassignment');
          assert.ok(barrier.errors.some((error) => error.hasErrorLabel?.('TransientTransactionError') || error.code === 112 || error.codeName === 'WriteConflict'));
          assert.equal(String((await Lead.findById(f.lead._id).lean()).assignedTo), String(f.secondRep._id));
        } else {
          assert.equal(result.response.status, 404, `${operation} must be denied after Company ${companyChange}`);
          assert.ok(barrier.errors.some((error) => error.hasErrorLabel?.('TransientTransactionError') || error.code === 112 || error.codeName === 'WriteConflict'));
          if (operation === 'create') assert.equal(await Lead.countDocuments({ companyId: f.company._id }), 0);
          else {
            const persisted = await Lead.findById(f.lead._id).lean();
            assert.ok(persisted, 'denied operation must leave the Lead in the database');
            assert.equal(persisted.title, f.lead.title);
            assert.equal(persisted.notes.length, f.lead.notes.length);
            assert.equal(String(persisted.companyId), String(f.company._id));
            if (operation === 'assignment' && companyChange === 'archive') {
              assert.equal(String(persisted.assignedTo), String(f.rep._id), 'denied assignment must not persist');
            }
          }
        }
      } finally { barrier.release(); barrier.restore(); }
    }

    await t.test('reassignment conflicts with Lead creation and retry denies it', () => race({ operation: 'create', companyChange: 'reassignment' }));
    await t.test('archive conflicts with Lead creation and retry denies it', () => race({ operation: 'create', companyChange: 'archive' }));
    await t.test('reassignment conflicts with Lead update and retry denies it', () => race({ operation: 'update', companyChange: 'reassignment' }));
    await t.test('archive conflicts with Lead update and retry denies it', () => race({ operation: 'update', companyChange: 'archive' }));
    await t.test('reassignment conflicts with Lead note append and retry denies it', () => race({ operation: 'notes', companyChange: 'reassignment' }));
    await t.test('archive conflicts with Lead note append and retry denies it', () => race({ operation: 'notes', companyChange: 'archive' }));
    await t.test('archive conflicts with Lead assignment and retry denies it', () => race({ operation: 'assignment', companyChange: 'archive' }));
    await t.test('manager Lead assignment retries and remains valid after Company reassignment', () => race({ operation: 'assignment', companyChange: 'reassignment' }));

    await t.test('parallel note appends cannot exceed the 100-note limit', async () => {
      const f = await fixture({ noteCount: 95 });
      const requests = Array.from({ length: 10 }, (_, index) => api(http.origin, `/leads/${f.lead._id}/notes`, f.repToken, {
        method: 'POST', body: { text: `Concurrent ${index}` },
      }));
      const results = await Promise.all(requests);
      assert.equal(results.filter((result) => result.response.status === 201).length, 5);
      assert.equal(results.filter((result) => result.response.status === 409 && result.payload.error.code === 'LEAD_NOTE_LIMIT_REACHED').length, 5);
      const persisted = await Lead.findById(f.lead._id).lean();
      assert.equal(persisted.notes.length, 100);
      assert.equal(persisted.notes.filter((note) => note.text.startsWith('Concurrent ')).length, 5);
    });

    await t.test('successful Lead create and update commit the Company guard and Lead write', async () => {
      const f = await fixture({ withLead: true });
      const before = (await Company.findById(f.company._id).lean()).__v;
      const createdResponse = await api(http.origin, '/leads', f.repToken, { method: 'POST', body: { title: 'Committed', companyId: String(f.company._id), status: 'Qualified' } });
      assert.equal(createdResponse.response.status, 201);
      created.leads.push(new mongoose.Types.ObjectId(createdResponse.payload.data.lead.id));
      const persistedCreated = await Lead.findById(createdResponse.payload.data.lead.id).lean();
      assert.equal(persistedCreated.title, 'Committed');
      assert.equal((await Company.findById(f.company._id).lean()).__v, before + 1);
      const updateVersion = (await Company.findById(f.company._id).lean()).__v;
      const updated = await api(http.origin, `/leads/${f.lead._id}`, f.repToken, { method: 'PATCH', body: { title: 'Updated' } });
      assert.equal(updated.response.status, 200);
      assert.equal((await Lead.findById(f.lead._id).lean()).title, 'Updated');
      assert.equal((await Company.findById(f.company._id).lean()).__v, updateVersion + 1);
    });

    await t.test('failure before Lead creation rolls back the Company guard', async () => {
      const f = await fixture();
      const before = (await Company.findById(f.company._id).lean()).__v;
      const original = Lead.create;
      Lead.create = async () => { throw new Error('injected failure before Lead insert'); };
      try {
        const response = await api(http.origin, '/leads', f.repToken, { method: 'POST', body: { title: 'Rollback', companyId: String(f.company._id), status: 'New' } });
        assert.equal(response.response.status, 500);
        assert.equal(await Lead.countDocuments({ companyId: f.company._id }), 0);
        assert.equal((await Company.findById(f.company._id).lean()).__v, before);
      } finally { Lead.create = original; }
    });

    await t.test('failure after staged Lead insert rolls back both writes', async () => {
      const f = await fixture();
      const before = (await Company.findById(f.company._id).lean()).__v;
      const original = Lead.create;
      Lead.create = async function createThenFail(documents, options) {
        await original.call(this, documents, options);
        throw new Error('injected failure after staged Lead insert');
      };
      try {
        const response = await api(http.origin, '/leads', f.repToken, { method: 'POST', body: { title: 'Rollback', companyId: String(f.company._id), status: 'New' } });
        assert.equal(response.response.status, 500);
        assert.equal(await Lead.countDocuments({ companyId: f.company._id }), 0);
        assert.equal((await Company.findById(f.company._id).lean()).__v, before);
      } finally { Lead.create = original; }
    });

    await t.test('DTO preparation failure after staged Lead insert rolls back both writes', async () => {
      const f = await fixture();
      const before = (await Company.findById(f.company._id).lean()).__v;
      const original = Lead.create;
      Lead.create = async function createThenBreakDto(documents, options) {
        const createdLeads = await original.call(this, documents, options);
        Object.defineProperty(createdLeads[0], 'title', {
          configurable: true,
          get() { throw new Error('injected DTO preparation failure'); },
        });
        return createdLeads;
      };
      try {
        const response = await api(http.origin, '/leads', f.repToken, {
          method: 'POST', body: { title: 'DTO rollback', companyId: String(f.company._id), status: 'New' },
        });
        assert.equal(response.response.status, 500);
        assert.equal(await Lead.countDocuments({ companyId: f.company._id }), 0);
        assert.equal((await Company.findById(f.company._id).lean()).__v, before);
      } finally { Lead.create = original; }
    });

    await t.test('failure after staged Lead update rolls back the Lead and Company changes', async () => {
      const f = await fixture({ withLead: true });
      const before = (await Company.findById(f.company._id).lean()).__v;
      const original = Lead.findOneAndUpdate;
      Lead.findOneAndUpdate = async function updateThenFail(...args) {
        await original.apply(this, args);
        throw new Error('injected failure after staged Lead update');
      };
      try {
        const response = await api(http.origin, `/leads/${f.lead._id}`, f.repToken, { method: 'PATCH', body: { title: 'Rollback update' } });
        assert.equal(response.response.status, 500);
        assert.equal((await Lead.findById(f.lead._id).lean()).title, f.lead.title);
        assert.equal((await Company.findById(f.company._id).lean()).__v, before);
      } finally { Lead.findOneAndUpdate = original; }
    });

    await t.test('failure after staged note append rolls back the note and Company guard', async () => {
      const f = await fixture({ withLead: true });
      const before = (await Company.findById(f.company._id).lean()).__v;
      const noteCount = f.lead.notes.length;
      const original = Lead.findOneAndUpdate;
      Lead.findOneAndUpdate = async function appendThenFail(filter, update, options) {
        const result = await original.call(this, filter, update, options);
        if (update.$push?.notes) throw new Error('injected failure after staged note append');
        return result;
      };
      try {
        const response = await api(http.origin, `/leads/${f.lead._id}/notes`, f.repToken, { method: 'POST', body: { text: 'Must roll back' } });
        assert.equal(response.response.status, 500);
        assert.equal((await Lead.findById(f.lead._id).lean()).notes.length, noteCount);
        assert.equal((await Company.findById(f.company._id).lean()).__v, before);
      } finally { Lead.findOneAndUpdate = original; }
    });
  } finally {
    if (http?.server.listening) await new Promise((resolve) => http.server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1) {
        const cleanup = await Promise.allSettled([
          created.leads.length ? Lead.deleteMany({ _id: { $in: created.leads } }) : Promise.resolve(),
          created.contacts.length ? Contact.deleteMany({ _id: { $in: created.contacts } }) : Promise.resolve(),
          created.companies.length ? Company.deleteMany({ _id: { $in: created.companies } }) : Promise.resolve(),
          created.users.length ? User.deleteMany({ _id: { $in: created.users } }) : Promise.resolve(),
        ]);
        const errors = cleanup.filter((result) => result.status === 'rejected').map((result) => result.reason);
        if (errors.length) throw new AggregateError(errors, 'Lead integration fixture cleanup failed');
      }
    } finally {
      await mongoose.disconnect();
    }
  }
});
