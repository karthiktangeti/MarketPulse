import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContactService } from '../src/services/contactService.js';
import {
  createContactSchema,
  listContactsQuerySchema,
  updateContactSchema,
} from '../src/validation/contactSchemas.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const secret = 'contact-test-secret-long-enough-for-hmac-sha256';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const silentLogger = { info() {}, warn() {}, error() {} };
const allRoles = Object.values(ROLES);

function makeUser(role, overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    firstName: role.split(' ')[0],
    lastName: 'User',
    email: `${role.toLowerCase().replaceAll(' ', '.')}@example.test`,
    passwordHash: 'sensitive-hash',
    role,
    isActive: true,
    ...overrides,
  };
}

function idOf(value) {
  if (value && typeof value === 'object') return String(value._id ?? value.id ?? value);
  return value == null ? null : String(value);
}

function fieldValue(row, key) {
  if (key === '_id') return row._id;
  return row[key];
}

function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((part) => matches(row, part));
    const actual = fieldValue(row, key);
    if (expected instanceof RegExp) return typeof actual === 'string' && expected.test(actual);
    if (expected && typeof expected === 'object' && '$in' in expected) {
      return expected.$in.map(idOf).includes(idOf(actual));
    }
    return idOf(actual) === idOf(expected);
  });
}

class FakeQuery {
  constructor(run, onSession = () => {}) {
    this.run = run;
    this.onSession = onSession;
    this.sortSpec = null;
    this.offset = 0;
    this.maximum = Infinity;
    this.sessionValue = null;
  }
  select() { return this; }
  lean() { return this; }
  session(value) { this.sessionValue = value; this.onSession(value); return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(value) { this.offset = value; return this; }
  limit(value) { this.maximum = value; return this; }
  exec() {
    let value = this.run();
    if (Array.isArray(value)) {
      if (this.sortSpec) {
        value = [...value].sort((left, right) => {
          for (const [field, direction] of Object.entries(this.sortSpec)) {
            const a = left[field] instanceof Date ? left[field].getTime() : idOf(left[field]) ?? '';
            const b = right[field] instanceof Date ? right[field].getTime() : idOf(right[field]) ?? '';
            const comparison = a < b ? -1 : a > b ? 1 : 0;
            if (comparison) return comparison * direction;
          }
          return 0;
        });
      }
      value = value.slice(this.offset, this.offset + this.maximum);
    }
    return Promise.resolve(value);
  }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
}

function makeUserModel(users) {
  return {
    findById(id) {
      return new FakeQuery(() => users.find((user) => String(user._id) === String(id)) || null);
    },
  };
}

function makeCompany(data = {}) {
  return {
    _id: data._id ?? new mongoose.Types.ObjectId(),
    __v: data.__v ?? 0,
    name: data.name ?? 'Example Company',
    assignedTo: data.assignedTo,
    isArchived: data.isArchived ?? false,
    ...data,
  };
}

function transientTransactionError() {
  const error = new Error('simulated transient transaction conflict');
  error.hasErrorLabel = (label) => label === 'TransientTransactionError';
  return error;
}

function makeSessionFactory({ beforeCommit } = {}) {
  const sessions = [];
  const startSession = async () => {
    const session = {
      stagedWrites: [],
      ended: false,
      attempts: 0,
      stage(write) { this.stagedWrites.push(write); },
      async withTransaction(work) {
        for (let attempt = 1; ; attempt += 1) {
          this.attempts += 1;
          this.stagedWrites = [];
          try {
            const result = await work(this);
            await beforeCommit?.({ session: this, attempt });
            for (const write of this.stagedWrites) write();
            this.stagedWrites = [];
            return result;
          } catch (error) {
            this.stagedWrites = [];
            if (error.hasErrorLabel?.('TransientTransactionError') && attempt < 3) continue;
            throw error;
          }
        }
      },
      async endSession() { this.ended = true; },
    };
    sessions.push(session);
    return session;
  };
  startSession.sessions = sessions;
  return startSession;
}

function makeCompanyModel(rows = [], { beforeGuard } = {}) {
  const operations = { findOne: [], distinct: [], updateOne: [] };
  return {
    rows,
    operations,
    distinct(field, filter) {
      return new FakeQuery(
        () => rows.filter((row) => matches(row, filter)).map((row) => row[field]),
        (session) => operations.distinct.push({ field, filter, session }),
      );
    },
    findOne(filter) {
      return new FakeQuery(
        () => rows.find((row) => matches(row, filter)) || null,
        (session) => operations.findOne.push({ filter, session }),
      );
    },
    async updateOne(filter, update, options = {}) {
      operations.updateOne.push({ filter, update, options });
      await beforeGuard?.({ rows, filter, update, options });
      const row = rows.find((candidate) => matches(candidate, filter));
      if (!row) return { matchedCount: 0 };
      const apply = () => {
        for (const [field, value] of Object.entries(update.$inc || {})) {
          row[field] = (row[field] ?? 0) + value;
        }
      };
      if (options.session?.stage) options.session.stage(apply);
      else apply();
      return { matchedCount: 1 };
    },
  };
}

function makeContact(data = {}) {
  const now = new Date('2026-12-09T10:00:00.000Z');
  return {
    _id: data._id ?? new mongoose.Types.ObjectId(),
    firstName: data.firstName ?? 'Ada',
    lastName: data.lastName ?? 'Lovelace',
    email: data.email,
    phone: data.phone,
    designation: data.designation,
    companyId: data.companyId,
    createdBy: data.createdBy,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
    ...data,
  };
}

function applyUpdate(row, update) {
  for (const [key, value] of Object.entries(update.$set || {})) row[key] = value;
  for (const key of Object.keys(update.$unset || {})) delete row[key];
  row.updatedAt = new Date('2026-12-09T10:01:00.000Z');
  return row;
}

function makeContactModel(rows = []) {
  return {
    rows,
    queryFilters: [],
    operations: { create: [], findOne: [], findOneAndUpdate: [] },
    async create(documents, options = {}) {
      const created = documents.map((data) => makeContact(data));
      this.operations.create.push({ documents, options });
      const append = () => rows.push(...created);
      if (options.session?.stage) options.session.stage(append);
      else append();
      return created;
    },
    find(filter) {
      this.queryFilters.push(filter);
      return new FakeQuery(() => rows.filter((row) => matches(row, filter)));
    },
    findOne(filter) {
      this.queryFilters.push(filter);
      return new FakeQuery(
        () => rows.find((row) => matches(row, filter)) || null,
        (session) => this.operations.findOne.push({ filter, session }),
      );
    },
    countDocuments(filter) {
      this.queryFilters.push(filter);
      return Promise.resolve(rows.filter((row) => matches(row, filter)).length);
    },
    findOneAndUpdate(filter, update, options = {}) {
      this.queryFilters.push(filter);
      this.operations.findOneAndUpdate.push({ filter, update, options });
      return new FakeQuery(() => {
        const row = rows.find((candidate) => matches(candidate, filter));
        if (!row) return null;
        const result = { ...row };
        applyUpdate(result, update);
        const commit = () => {
          for (const key of Object.keys(row)) if (!Object.hasOwn(result, key)) delete row[key];
          Object.assign(row, result);
        };
        if (options.session?.stage) options.session.stage(commit);
        else commit();
        return result;
      });
    },
  };
}

function authToken(user) {
  return issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
}

async function withServer(users, CompanyModel, ContactModel, callback, startSession = makeSessionFactory()) {
  const UserModel = makeUserModel(users);
  const app = createApp({
    config,
    logger: silentLogger,
    authDependencies: { UserModel },
    contactDependencies: { CompanyModel, ContactModel, startSession },
  });
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    return await callback(origin, users.map((user) => authToken(user)), startSession);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

function bearer(token) { return { authorization: `Bearer ${token}` }; }

async function request(origin, path, token, options = {}) {
  return fetch(`${origin}/api/v1/contacts${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? bearer(token) : {}),
      ...options.headers,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

test('Contact Zod schemas normalize values and reject invalid or protected fields', () => {
  const parsed = createContactSchema.parse({
    firstName: ' Ada ',
    lastName: ' Lovelace ',
    companyId: '507f1f77bcf86cd799439011',
    email: ' ADA@Example.test ',
    phone: ' 555-0123 ',
    designation: ' Engineer ',
  });
  assert.deepEqual(parsed, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyId: '507f1f77bcf86cd799439011',
    email: 'ada@example.test',
    phone: '555-0123',
    designation: 'Engineer',
  });
  assert.equal(createContactSchema.safeParse({ firstName: ' ', lastName: 'L', companyId: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: 'invalid' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A'.repeat(101), lastName: 'L', companyId: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L'.repeat(101), companyId: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', email: 'bad-email' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', email: `${'a'.repeat(246)}@test.com` }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', phone: 'p'.repeat(51) }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', designation: 'd'.repeat(101) }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', createdBy: '507f1f77bcf86cd799439012' }).success, false);
  assert.equal(createContactSchema.safeParse({ firstName: 'A', lastName: 'L', companyId: '507f1f77bcf86cd799439011', _id: '507f1f77bcf86cd799439012' }).success, false);

  assert.deepEqual(updateContactSchema.parse({ firstName: ' New Name ' }), { firstName: 'New Name' });
  assert.deepEqual(updateContactSchema.parse({ email: null, phone: '  ', designation: '' }), {
    email: null, phone: null, designation: null,
  });
  assert.equal(updateContactSchema.safeParse({}).success, false);
  assert.equal(updateContactSchema.safeParse({ firstName: null }).success, false);
  assert.equal(updateContactSchema.safeParse({ firstName: ' ' }).success, false);
  assert.equal(updateContactSchema.safeParse({ companyId: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(updateContactSchema.safeParse({ updatedAt: 'now' }).success, false);
  assert.equal(updateContactSchema.safeParse({ email: 'invalid' }).success, false);

  assert.deepEqual(listContactsQuerySchema.parse({}), {
    page: 1, limit: 25, sortBy: 'updatedAt', sortOrder: 'desc',
  });
  assert.equal(listContactsQuerySchema.safeParse({ page: '0' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ limit: '101' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ page: '9007199254740991', limit: '100' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ search: 's'.repeat(101) }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ sortBy: 'email' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ sortOrder: 'random' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ companyId: 'bad' }).success, false);
  assert.equal(listContactsQuerySchema.safeParse({ regex: '.*' }).success, false);
});

test('Contact service builds Company-scoped filters and representative ownership predicates', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const activeOwned = makeCompany({ assignedTo: rep._id });
  const activeOther = makeCompany({ assignedTo: new mongoose.Types.ObjectId() });
  const archivedOwned = makeCompany({ assignedTo: rep._id, isArchived: true });
  const CompanyModel = makeCompanyModel([activeOwned, activeOther, archivedOwned]);
  const ContactModel = makeContactModel([
    makeContact({ companyId: activeOwned._id }),
    makeContact({ companyId: activeOther._id }),
    makeContact({ companyId: archivedOwned._id }),
  ]);
  const service = createContactService({ CompanyModel, ContactModel, startSession: makeSessionFactory() });

  const result = await service.list({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, {
    page: 1, limit: 25, sortBy: 'updatedAt', sortOrder: 'desc',
  });
  assert.equal(result.items.length, 1);
  assert.deepEqual(ContactModel.queryFilters[0].companyId.$in.map(String), [String(activeOwned._id)]);

  await assert.rejects(
    service.update({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, String(ContactModel.rows[1]._id), { firstName: 'Nope' }),
    (error) => error.statusCode === 404 && error.code === 'CONTACT_NOT_FOUND',
  );
  const updateFilter = ContactModel.queryFilters.at(-1);
  assert.equal(String(updateFilter._id), String(ContactModel.rows[1]._id));
  assert.deepEqual(updateFilter.companyId.$in.map(String), [String(activeOwned._id)]);
});

test('Contact create and update coordinate Company and Contact writes in one transaction session', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: rep._id });
  const contact = makeContact({ companyId: company._id });

  for (const operation of ['create', 'update']) {
    const startSession = makeSessionFactory();
    const CompanyModel = makeCompanyModel([company]);
    const ContactModel = makeContactModel(operation === 'update' ? [contact] : []);
    const service = createContactService({ CompanyModel, ContactModel, startSession });
    if (operation === 'create') {
      await service.create({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, {
        firstName: 'A', lastName: 'B', companyId: String(company._id),
      });
    } else {
      await service.update({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, String(contact._id), {
        firstName: 'Updated',
      });
    }

    const [session] = startSession.sessions;
    assert.equal(session.attempts, 1);
    assert.equal(session.ended, true);
    assert.equal(CompanyModel.operations.updateOne.length, 1);
    assert.equal(CompanyModel.operations.findOne[0].session, session);
    assert.equal(CompanyModel.operations.updateOne[0].options.session, session);
    assert.deepEqual(CompanyModel.operations.updateOne[0].update, { $inc: { __v: 1 } });
    assert.equal(CompanyModel.operations.updateOne[0].filter.assignedTo.toString(), String(rep._id));
    assert.equal(CompanyModel.operations.updateOne[0].filter.isArchived, false);
    if (operation === 'create') {
      assert.equal(ContactModel.operations.create[0].options.session, session);
    } else {
      assert.equal(CompanyModel.operations.distinct[0].session, session);
      assert.equal(ContactModel.operations.findOne[0].session, session);
      assert.equal(ContactModel.operations.findOneAndUpdate[0].options.session, session);
    }
  }
});

test('Contact writes retry and recheck authorization after Company reassignment or archive conflicts', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);

  for (const operation of ['create', 'update']) {
    for (const change of ['reassignment', 'archive']) {
      const company = makeCompany({ assignedTo: rep._id });
      const contact = makeContact({ companyId: company._id });
      let changed = false;
      const CompanyModel = makeCompanyModel([company], {
        beforeGuard: async ({ rows }) => {
          if (changed) return;
          changed = true;
          if (change === 'reassignment') rows[0].assignedTo = otherRep._id;
          else rows[0].isArchived = true;
          throw transientTransactionError();
        },
      });
      const ContactModel = makeContactModel(operation === 'update' ? [contact] : []);
      const startSession = makeSessionFactory();
      const service = createContactService({ CompanyModel, ContactModel, startSession });
      const auth = { userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE };
      const write = operation === 'create'
        ? service.create(auth, { firstName: 'A', lastName: 'B', companyId: String(company._id) })
        : service.update(auth, String(contact._id), { firstName: 'Denied' });

      await assert.rejects(write, (error) => error.statusCode === 404);
      const [session] = startSession.sessions;
      assert.equal(session.attempts, 2);
      assert.equal(session.ended, true);
      if (operation === 'create') {
        assert.equal(ContactModel.operations.create.length, 0);
        assert.equal(ContactModel.rows.length, 0);
      } else {
        assert.equal(ContactModel.operations.findOneAndUpdate.length, 0);
        assert.equal(contact.firstName, 'Ada');
      }
    }
  }
});

test('a failed Contact transaction discards staged Company and Contact writes and closes its session', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const company = makeCompany();
  const CompanyModel = makeCompanyModel([company]);
  const ContactModel = makeContactModel();
  const startSession = makeSessionFactory({ beforeCommit: async () => { throw new Error('simulated commit failure'); } });
  const service = createContactService({ CompanyModel, ContactModel, startSession });

  await assert.rejects(service.create({ userId: String(admin._id), role: ROLES.ADMIN }, {
    firstName: 'A', lastName: 'B', companyId: String(company._id),
  }), /simulated commit failure/);
  assert.equal(ContactModel.rows.length, 0);
  assert.equal(company.__v, 0);
  assert.equal(startSession.sessions[0].ended, true);
});

test('Contact HTTP routes use JWT middleware, role scopes, archived rules, and DTO allowlists', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const activeOwned = makeCompany({ assignedTo: rep._id });
  const activeOther = makeCompany({ assignedTo: otherRep._id });
  const archivedOwned = makeCompany({ assignedTo: rep._id, isArchived: true });
  const companies = makeCompanyModel([activeOwned, activeOther, archivedOwned]);
  const contacts = makeContactModel([
    makeContact({ companyId: activeOwned._id, email: 'ada@example.test', phone: '555-0101', designation: 'Engineer', createdBy: admin._id }),
    makeContact({ firstName: 'Grace', companyId: activeOther._id, email: 'grace@example.test', phone: '555-0102', designation: 'Analyst' }),
    makeContact({ firstName: 'Katherine', companyId: archivedOwned._id, email: 'kat@example.test', phone: '555-0103', designation: 'Director' }),
  ]);
  const users = [admin, manager, rep, otherRep, marketing];

  await withServer(users, companies, contacts, async (origin, tokens) => {
    assert.equal((await request(origin, '/', null)).status, 401);
    assert.equal((await request(origin, '/', 'invalid-token')).status, 401);
    for (const token of tokens) {
      const response = await request(origin, '/', token);
      assert.equal(response.status, 200);
    }

    const adminList = await (await request(origin, '/', tokens[0])).json();
    const managerList = await (await request(origin, '/', tokens[1])).json();
    const repList = await (await request(origin, '/', tokens[2])).json();
    const marketingList = await (await request(origin, '/', tokens[4])).json();
    assert.equal(adminList.data.items.length, 3);
    assert.equal(managerList.data.items.length, 3);
    assert.deepEqual(repList.data.items.map((item) => item.firstName), ['Ada']);
    assert.deepEqual(marketingList.data.items.map((item) => item.firstName), ['Ada', 'Grace']);
    for (const item of marketingList.data.items) {
      assert.deepEqual(Object.keys(item).sort(), ['companyId', 'designation', 'email', 'firstName', 'id', 'lastName']);
      assert.equal(JSON.stringify(item).includes('phone'), false);
      assert.equal(JSON.stringify(item).includes('createdBy'), false);
      assert.equal(JSON.stringify(item).includes('passwordHash'), false);
    }
    assert.equal(JSON.stringify(adminList).includes('createdBy'), false);
    assert.equal(JSON.stringify(adminList).includes('passwordHash'), false);

    const archivedAdmin = await request(origin, `/${contacts.rows[2]._id}`, tokens[0]);
    const archivedManager = await request(origin, `/${contacts.rows[2]._id}`, tokens[1]);
    const archivedRep = await request(origin, `/${contacts.rows[2]._id}`, tokens[2]);
    const archivedMarketing = await request(origin, `/${contacts.rows[2]._id}`, tokens[4]);
    assert.equal(archivedAdmin.status, 200);
    assert.equal(archivedManager.status, 200);
    assert.equal(archivedRep.status, 404);
    assert.equal(archivedMarketing.status, 404);

    const repOutOfScope = await request(origin, `/${contacts.rows[1]._id}`, tokens[2]);
    const repMissing = await request(origin, `/${new mongoose.Types.ObjectId()}`, tokens[2]);
    assert.equal(repOutOfScope.status, 404);
    const outOfScopePayload = await repOutOfScope.json();
    const missingPayload = await repMissing.json();
    assert.deepEqual(outOfScopePayload, missingPayload);
    assert.equal(missingPayload.error.code, 'CONTACT_NOT_FOUND');

    const marketingWrite = await request(origin, `/${contacts.rows[0]._id}`, tokens[4], {
      method: 'PATCH', body: { firstName: 'Denied' },
    });
    const marketingCreate = await request(origin, '/', tokens[4], {
      method: 'POST', body: { firstName: 'Denied', lastName: 'User', companyId: String(activeOwned._id) },
    });
    assert.equal(marketingWrite.status, 403);
    assert.equal(marketingCreate.status, 403);
  });
});

test('Contact creation derives creator, validates active Company scope, and rejects protected fields', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const activeOwned = makeCompany({ assignedTo: rep._id });
  const activeOther = makeCompany({ assignedTo: otherRep._id });
  const archivedOwned = makeCompany({ assignedTo: rep._id, isArchived: true });
  const companies = makeCompanyModel([activeOwned, activeOther, archivedOwned]);
  const contacts = makeContactModel();
  const users = [admin, manager, rep, otherRep, marketing];

  await withServer(users, companies, contacts, async (origin, tokens) => {
    for (const [index, role] of [[0, ROLES.ADMIN], [1, ROLES.SALES_MANAGER], [2, ROLES.SALES_REPRESENTATIVE]]) {
      const companyId = role === ROLES.SALES_REPRESENTATIVE ? activeOwned._id : activeOther._id;
      const response = await request(origin, '/', tokens[index], {
        method: 'POST',
        body: { firstName: '  New ', lastName: ' Contact ', companyId: String(companyId), email: ' NEW@Example.test ' },
      });
      assert.equal(response.status, 201, `${role}: ${await response.clone().text()}`);
      const payload = await response.json();
      assert.equal(payload.success, true);
      assert.equal(payload.data.contact.firstName, 'New');
      assert.equal(payload.data.contact.email, 'new@example.test');
      assert.equal(String(contacts.rows.at(-1).createdBy), String(users[index]._id));
      assert.equal(Object.hasOwn(payload.data.contact, 'createdBy'), false);
    }

    for (const [index, companyId] of [[2, activeOther._id], [2, archivedOwned._id], [0, archivedOwned._id]]) {
      const denied = await request(origin, '/', tokens[index], {
        method: 'POST', body: { firstName: 'Bad', lastName: 'Company', companyId: String(companyId) },
      });
      assert.equal(denied.status, 404);
      assert.equal((await denied.json()).error.code, 'COMPANY_NOT_FOUND');
    }

    const protectedBody = await request(origin, '/', tokens[0], {
      method: 'POST',
      body: { firstName: 'Bad', lastName: 'Creator', companyId: String(activeOwned._id), createdBy: String(rep._id) },
    });
    const unknownBody = await request(origin, '/', tokens[0], {
      method: 'POST',
      body: { firstName: 'Bad', lastName: 'Field', companyId: String(activeOwned._id), isArchived: false },
    });
    assert.equal(protectedBody.status, 400);
    assert.equal(unknownBody.status, 400);
  });
});

test('Contact PATCH applies partial/null semantics with atomic ownership and active Company filters', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const activeOwned = makeCompany({ assignedTo: rep._id });
  const activeOther = makeCompany({ assignedTo: otherRep._id });
  const archivedOwned = makeCompany({ assignedTo: rep._id, isArchived: true });
  const companies = makeCompanyModel([activeOwned, activeOther, archivedOwned]);
  const own = makeContact({ companyId: activeOwned._id, email: 'ada@example.test', phone: '555-1000', designation: 'Engineer' });
  const other = makeContact({ companyId: activeOther._id });
  const archived = makeContact({ companyId: archivedOwned._id });
  const contacts = makeContactModel([own, other, archived]);
  const users = [admin, manager, rep, otherRep, marketing];

  await withServer(users, companies, contacts, async (origin, tokens) => {
    const repPatch = await request(origin, `/${own._id}`, tokens[2], {
      method: 'PATCH', body: { firstName: '  Ada New ', phone: '  ', designation: null },
    });
    assert.equal(repPatch.status, 200, await repPatch.clone().text());
    const payload = await repPatch.json();
    assert.equal(payload.data.contact.firstName, 'Ada New');
    assert.equal(payload.data.contact.email, 'ada@example.test');
    assert.equal(Object.hasOwn(payload.data.contact, 'phone'), false);
    assert.equal(Object.hasOwn(payload.data.contact, 'designation'), false);
    assert.equal(own.phone, undefined);
    assert.equal(own.designation, undefined);
    const repFilter = contacts.queryFilters.at(-1);
    assert.equal(String(repFilter._id), String(own._id));
    assert.equal(String(repFilter.companyId), String(activeOwned._id));

    const managerEditArchived = await request(origin, `/${archived._id}`, tokens[1], {
      method: 'PATCH', body: { lastName: 'Denied' },
    });
    const adminEditArchived = await request(origin, `/${archived._id}`, tokens[0], {
      method: 'PATCH', body: { lastName: 'Denied' },
    });
    assert.equal(managerEditArchived.status, 404);
    assert.equal(adminEditArchived.status, 404);

    const repOutOfScope = await request(origin, `/${other._id}`, tokens[2], {
      method: 'PATCH', body: { firstName: 'Denied' },
    });
    const repMissing = await request(origin, `/${new mongoose.Types.ObjectId()}`, tokens[2], {
      method: 'PATCH', body: { firstName: 'Denied' },
    });
    assert.equal(repOutOfScope.status, 404);
    assert.deepEqual(await repOutOfScope.json(), await repMissing.json());

    for (const [index, role] of [[0, ROLES.ADMIN], [1, ROLES.SALES_MANAGER]]) {
      const updated = await request(origin, `/${own._id}`, tokens[index], {
        method: 'PATCH', body: { lastName: `${role} Edit` },
      });
      assert.equal(updated.status, 200, role);
    }

    for (const body of [
      { firstName: null },
      { firstName: '   ' },
      { companyId: String(activeOther._id) },
      { createdBy: String(admin._id) },
      { _id: String(own._id) },
      { updatedAt: '2026-12-09T00:00:00Z' },
      {},
    ]) {
      const invalid = await request(origin, `/${own._id}`, tokens[0], { method: 'PATCH', body });
      assert.equal(invalid.status, 400, JSON.stringify(body));
    }

    const marketingEdit = await request(origin, `/${own._id}`, tokens[4], {
      method: 'PATCH', body: { firstName: 'No' },
    });
    assert.equal(marketingEdit.status, 403);
  });
});

test('Contact list filtering, escaped literal search, sorting, and pagination stay database-side', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const company = makeCompany();
  const companies = makeCompanyModel([company]);
  const contacts = makeContactModel([
    makeContact({ firstName: 'Literal.*', lastName: 'A', companyId: company._id, createdAt: new Date('2026-01-01') }),
    makeContact({ firstName: 'LiteralABC', lastName: 'B', companyId: company._id, createdAt: new Date('2026-02-01') }),
    makeContact({ firstName: 'Other', lastName: 'C', companyId: company._id, createdAt: new Date('2026-03-01') }),
  ]);

  await withServer([admin], companies, contacts, async (origin, tokens) => {
    const literal = await request(origin, '/?search=.*', tokens[0]);
    assert.equal(literal.status, 200);
    const literalPayload = await literal.json();
    assert.deepEqual(literalPayload.data.items.map((contact) => contact.firstName), ['Literal.*']);
    assert.deepEqual(literalPayload.data.pagination, { page: 1, limit: 25, totalItems: 1, totalPages: 1 });

    const page = await request(origin, '/?page=2&limit=1&sortBy=firstName&sortOrder=asc', tokens[0]);
    assert.equal(page.status, 200);
    const pagePayload = await page.json();
    assert.deepEqual(pagePayload.data.items.map((contact) => contact.firstName), ['LiteralABC']);
    assert.deepEqual(pagePayload.data.pagination, { page: 2, limit: 1, totalItems: 3, totalPages: 3 });
    assert.deepEqual(contacts.queryFilters.at(-1).companyId.$in.map(String), [String(company._id)]);

    for (const query of ['?page=0', '?limit=101', '?sortBy=email', '?sortOrder=sideways', '?search=' + 'x'.repeat(101), '?unexpected=1']) {
      const invalid = await request(origin, `/${query}`, tokens[0]);
      assert.equal(invalid.status, 400, query);
    }
  });
});

test('Contact service keeps the Marketing DTO strictly restricted', async () => {
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const company = makeCompany();
  const contact = makeContact({
    companyId: company._id,
    email: 'market@example.test',
    phone: '555-0199',
    designation: 'Buyer',
    createdBy: new mongoose.Types.ObjectId(),
  });
  const service = createContactService({
    CompanyModel: makeCompanyModel([company]),
    ContactModel: makeContactModel([contact]),
  });
  const dto = await service.getById({ userId: String(marketing._id), role: ROLES.MARKETING_MANAGER }, String(contact._id));
  assert.deepEqual(Object.keys(dto).sort(), ['companyId', 'designation', 'email', 'firstName', 'id', 'lastName']);
  assert.deepEqual(dto, {
    id: String(contact._id),
    firstName: contact.firstName,
    lastName: contact.lastName,
    email: contact.email,
    designation: contact.designation,
    companyId: String(company._id),
  });
});
