import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { createLeadService } from '../src/services/leadService.js';
import {
  appendLeadNoteSchema, assignLeadSchema, createLeadSchema, listLeadsQuerySchema, updateLeadSchema,
} from '../src/validation/leadSchemas.js';
import { ROLES } from '../src/utils/roles.js';

const secret = 'lead-test-secret-long-enough-for-hmac-sha256';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const logger = { info() {}, warn() {}, error() {} };

function id() { return new mongoose.Types.ObjectId(); }
function idString(value) { return String(value?._id ?? value?.id ?? value); }
function makeUser(role, fields = {}) {
  return { _id: id(), firstName: role.split(' ')[0], lastName: 'Person', email: `${id()}@example.test`, passwordHash: 'private-hash', role, isActive: true, ...fields };
}
function makeCompany(fields = {}) { return { _id: id(), __v: 0, isArchived: false, assignedTo: undefined, ...fields }; }
function makeLead(fields = {}) {
  const now = new Date('2026-12-09T08:00:00.000Z');
  return { _id: id(), title: 'Example opportunity', companyId: id(), assignedTo: id(), status: 'New', notes: [], createdBy: id(), createdAt: now, updatedAt: now, ...fields };
}

function matches(row, filter = {}) {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') { if (!expected.some((part) => matches(row, part))) return false; continue; }
    if (key === '$expr') {
      const cap = expected.$lt[1];
      if ((row.notes || []).length >= cap) return false;
      continue;
    }
    const actual = row[key];
    if (expected instanceof RegExp) { if (!expected.test(actual || '')) return false; continue; }
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected && !expected.$in.map(idString).includes(idString(actual))) return false;
      if ('$gte' in expected && !(actual instanceof Date && actual >= expected.$gte)) return false;
      if ('$lte' in expected && !(actual instanceof Date && actual <= expected.$lte)) return false;
      if (!('$in' in expected) && !('$gte' in expected) && !('$lte' in expected)) {
        if (idString(actual) !== idString(expected)) return false;
      }
      continue;
    }
    if (idString(actual) !== idString(expected)) return false;
  }
  return true;
}

class Query {
  constructor(run) { this.run = run; this.sortSpec = null; this.offset = 0; this.maximum = Infinity; this.sessionValue = null; }
  select() { return this; }
  lean() { return this; }
  session(session) { this.sessionValue = session; return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(value) { this.offset = value; return this; }
  limit(value) { this.maximum = value; return this; }
  async exec() {
    let result = await this.run();
    if (Array.isArray(result)) {
      if (this.sortSpec) result = [...result].sort((a, b) => {
        for (const [field, direction] of Object.entries(this.sortSpec)) {
          const av = a[field] instanceof Date ? a[field].getTime() : idString(a[field]) || '';
          const bv = b[field] instanceof Date ? b[field].getTime() : idString(b[field]) || '';
          if (av !== bv) return (av < bv ? -1 : 1) * direction;
        }
        return 0;
      });
      result = result.slice(this.offset, this.offset + this.maximum);
    }
    return result;
  }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
}

function makeSessionFactory() {
  const sessions = [];
  const startSession = async () => {
    const session = {
      writes: [], ended: false, inTransaction: false,
      stage(write) { this.writes.push(write); },
      async withTransaction(work) {
        this.writes = [];
        this.inTransaction = true;
        try {
          await work(this);
          for (const write of this.writes) write();
        } finally {
          this.inTransaction = false;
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

function makeModels({ users, companies, contacts = [], leads = [] }) {
  const UserModel = {
    findById(userId) { return new Query(() => users.find((user) => idString(user._id) === idString(userId)) || null); },
    findOne(filter) { return new Query(() => users.find((user) => matches(user, filter)) || null); },
    find(filter) { return new Query(() => users.filter((user) => matches(user, filter))); },
  };
  const CompanyModel = {
    distinct(field, filter) { return new Query(() => companies.filter((row) => matches(row, filter)).map((row) => row[field])); },
    findOne(filter) { return new Query(() => companies.find((row) => matches(row, filter)) || null); },
    async updateOne(filter, update, { session } = {}) {
      const row = companies.find((company) => matches(company, filter));
      if (!row) return { matchedCount: 0 };
      const write = () => { row.__v = (row.__v || 0) + update.$inc.__v; };
      if (session?.stage) session.stage(write); else write();
      return { matchedCount: 1 };
    },
  };
  const ContactModel = {
    findOne(filter) { return new Query(() => contacts.find((row) => matches(row, filter)) || null); },
  };
  const LeadModel = {
    rows: leads,
    countDocuments(filter) { return Promise.resolve(leads.filter((row) => matches(row, filter)).length); },
    find(filter) { return new Query(() => leads.filter((row) => matches(row, filter))); },
    findOne(filter) { return new Query(() => leads.find((row) => matches(row, filter)) || null); },
    create(documents, { session } = {}) {
      const created = documents.map((row) => makeLead({ ...row, notes: [] }));
      const write = () => leads.push(...created);
      if (session?.stage) session.stage(write); else write();
      return Promise.resolve(created);
    },
    findOneAndUpdate(filter, update, { session } = {}) {
      return new Query(() => {
        const row = leads.find((candidate) => matches(candidate, filter));
        if (!row) return null;
        const result = { ...row, notes: [...(row.notes || [])] };
        for (const [field, value] of Object.entries(update.$set || {})) result[field] = value;
        for (const field of Object.keys(update.$unset || {})) delete result[field];
        if (update.$push?.notes) result.notes.push(update.$push.notes);
        result.updatedAt = new Date('2026-12-09T08:01:00.000Z');
        const write = () => Object.assign(row, result);
        if (session?.stage) session.stage(write); else write();
        return result;
      });
    },
  };
  return { UserModel, CompanyModel, ContactModel, LeadModel };
}

async function serve(users, models, run) {
  const app = createApp({
    config, logger,
    authDependencies: { UserModel: models.UserModel },
    leadDependencies: { ...models, startSession: makeSessionFactory() },
  });
  const server = createServer(app);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tokens = users.map((user) => issueAccessToken(user._id, { secret, expiresInSeconds: 900 }));
  try { await run(origin, tokens); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

async function request(origin, path, token, { method = 'GET', body } = {}) {
  const response = await fetch(`${origin}/api/v1/leads${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json() };
}

test('Lead request schemas enforce approved fields, bounds, and normalization', () => {
  const companyId = String(id());
  assert.deepEqual(createLeadSchema.parse({ title: '  Renewal  ', companyId, status: 'New', estimatedValue: 0 }), {
    title: 'Renewal', companyId, status: 'New', estimatedValue: 0,
  });
  assert.equal(createLeadSchema.safeParse({ title: '', companyId, status: 'New' }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x'.repeat(201), companyId, status: 'New' }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'Unknown' }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'New', createdBy: companyId }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'New', estimatedValue: -1 }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'New', nextFollowUpAt: 'not a date' }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'New', contactId: 'bad' }).success, false);
  assert.equal(createLeadSchema.safeParse({ title: 'x', companyId, status: 'New', notes: [] }).success, false);
  assert.deepEqual(updateLeadSchema.parse({ contactId: null, estimatedValue: null, nextFollowUpAt: null }), {
    contactId: null, estimatedValue: null, nextFollowUpAt: null,
  });
  assert.equal(updateLeadSchema.safeParse({}).success, false);
  for (const protectedField of ['companyId', 'assignedTo', 'createdBy', 'notes', '_id']) {
    assert.equal(updateLeadSchema.safeParse({ [protectedField]: companyId }).success, false);
  }
  assert.equal(assignLeadSchema.safeParse({ assignedTo: null }).success, false);
  assert.equal(assignLeadSchema.safeParse({ assignedTo: companyId, note: 'no' }).success, false);
  assert.equal(appendLeadNoteSchema.safeParse({ text: ' ' }).success, false);
  assert.equal(appendLeadNoteSchema.safeParse({ text: 'x'.repeat(5001) }).success, false);
  assert.deepEqual(appendLeadNoteSchema.parse({ text: '  Follow up  ' }), { text: 'Follow up' });
  assert.deepEqual(listLeadsQuerySchema.parse({}), { page: 1, limit: 25, sortBy: 'updatedAt', sortOrder: 'desc' });
  assert.equal(listLeadsQuerySchema.safeParse({ limit: '101' }).success, false);
  assert.equal(listLeadsQuerySchema.safeParse({ search: 'x'.repeat(101) }).success, false);
  assert.equal(listLeadsQuerySchema.safeParse({ regex: '.*' }).success, false);
  assert.equal(listLeadsQuerySchema.safeParse({ sortBy: 'assignedTo' }).success, false);
  assert.equal(listLeadsQuerySchema.safeParse({ nextFollowUpFrom: '2026-12-10T00:00:00Z', nextFollowUpTo: '2026-12-09T00:00:00Z' }).success, false);
});

test('Lead HTTP endpoints enforce role, ownership, relationship, DTO, and mutation rules', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const company = makeCompany({ assignedTo: rep._id });
  const otherCompany = makeCompany({ assignedTo: otherRep._id });
  const archived = makeCompany({ assignedTo: rep._id, isArchived: true });
  const contact = { _id: id(), companyId: company._id };
  const foreignContact = { _id: id(), companyId: otherCompany._id };
  const ownLead = makeLead({ companyId: company._id, assignedTo: rep._id, createdBy: admin._id });
  const otherLead = makeLead({ companyId: otherCompany._id, assignedTo: otherRep._id });
  const archivedLead = makeLead({ companyId: archived._id, assignedTo: rep._id });
  const models = makeModels({ users: [admin, manager, rep, otherRep, marketing], companies: [company, otherCompany, archived], contacts: [contact, foreignContact], leads: [ownLead, otherLead, archivedLead] });
  const tokens = [admin, manager, rep, otherRep, marketing].map((user) => issueAccessToken(user._id, { secret, expiresInSeconds: 900 }));
  await serve([admin, manager, rep, otherRep, marketing], models, async (origin) => {
    const [adminToken, managerToken, repToken, otherToken, marketingToken] = tokens;
    assert.equal((await request(origin, '/', null)).response.status, 401);
    assert.equal((await request(origin, '/', marketingToken)).response.status, 403);
    assert.equal((await request(origin, `/${ownLead._id}`, repToken)).response.status, 200);
    assert.equal((await request(origin, `/${otherLead._id}`, repToken)).payload.error.code, 'LEAD_NOT_FOUND');
    const absent = await request(origin, `/${id()}`, repToken);
    const hidden = await request(origin, `/${otherLead._id}`, repToken);
    assert.equal(absent.response.status, 404);
    assert.deepEqual(absent.payload, hidden.payload);
    assert.equal((await request(origin, `/${archivedLead._id}`, repToken)).response.status, 404);
    assert.equal((await request(origin, `/${archivedLead._id}`, adminToken)).response.status, 200);
    assert.equal((await request(origin, `/${archivedLead._id}`, managerToken)).response.status, 200);

    const created = await request(origin, '/', repToken, { method: 'POST', body: { title: 'Created', companyId: String(company._id), status: 'New', contactId: String(contact._id) } });
    assert.equal(created.response.status, 201);
    assert.equal(created.payload.data.lead.assignedTo.id, String(rep._id));
    assert.equal(created.payload.data.lead.createdBy, undefined);
    assert.equal(created.payload.data.lead.passwordHash, undefined);
    assert.equal((await request(origin, '/', repToken, { method: 'POST', body: { title: 'Foreign Contact', companyId: String(company._id), status: 'New', contactId: String(foreignContact._id) } })).response.status, 404);
    assert.equal((await request(origin, '/', repToken, { method: 'POST', body: { title: 'Archived', companyId: String(archived._id), status: 'New' } })).response.status, 404);
    assert.equal((await request(origin, '/', repToken, { method: 'POST', body: { title: 'Spoof', companyId: String(company._id), status: 'New', assignedTo: String(otherRep._id) } })).response.status, 400);
    assert.equal((await request(origin, '/', managerToken, { method: 'POST', body: { title: 'No assignee', companyId: String(company._id), status: 'New' } })).response.status, 400);
    const inactiveRep = makeUser(ROLES.SALES_REPRESENTATIVE, { isActive: false });
    models.UserModel.findOne = (filter) => new Query(() => [admin, manager, rep, otherRep, marketing, inactiveRep].find((user) => matches(user, filter)) || null);
    assert.equal((await request(origin, '/', adminToken, { method: 'POST', body: { title: 'Inactive target', companyId: String(company._id), status: 'New', assignedTo: String(inactiveRep._id) } })).response.status, 400);
    const managerCreated = await request(origin, '/', managerToken, { method: 'POST', body: { title: 'Manager created', companyId: String(company._id), status: 'Qualified', assignedTo: String(otherRep._id) } });
    assert.equal(managerCreated.response.status, 201);
    assert.deepEqual(Object.keys(managerCreated.payload.data.lead.assignedTo).sort(), ['firstName', 'id', 'lastName']);
    const adminCreated = await request(origin, '/', adminToken, { method: 'POST', body: { title: 'Admin created', companyId: String(company._id), status: 'New', assignedTo: String(rep._id) } });
    assert.equal(adminCreated.response.status, 201);
    assert.equal((await request(origin, `/${adminCreated.payload.data.lead.id}`, managerToken, { method: 'PATCH', body: { title: 'Manager edit' } })).response.status, 200);
    assert.equal((await request(origin, `/${ownLead._id}/assignment`, managerToken, { method: 'PATCH', body: { assignedTo: String(rep._id) } })).response.status, 200);
    assert.equal((await request(origin, `/${ownLead._id}/notes`, managerToken, { method: 'POST', body: { text: 'Manager note' } })).response.status, 201);
    assert.equal((await request(origin, '/', marketingToken, { method: 'POST', body: { title: 'Denied', companyId: String(company._id), status: 'New' } })).response.status, 403);
    assert.equal((await request(origin, `/${ownLead._id}`, marketingToken, { method: 'PATCH', body: { title: 'Denied' } })).response.status, 403);
    assert.equal((await request(origin, `/${ownLead._id}/assignment`, marketingToken, { method: 'PATCH', body: { assignedTo: String(rep._id) } })).response.status, 403);

    const updated = await request(origin, `/${ownLead._id}`, repToken, { method: 'PATCH', body: { status: 'Lost', contactId: null } });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.payload.data.lead.status, 'Lost');
    assert.equal(updated.payload.data.lead.contactId, undefined);
    assert.equal(updated.payload.data.lead.title, ownLead.title, 'omitted fields remain unchanged');
    const cleared = await request(origin, `/${ownLead._id}`, repToken, { method: 'PATCH', body: { estimatedValue: null, nextFollowUpAt: null } });
    assert.equal(cleared.response.status, 200);
    assert.equal(cleared.payload.data.lead.estimatedValue, undefined);
    assert.equal(cleared.payload.data.lead.nextFollowUpAt, undefined);
    assert.equal((await request(origin, `/${ownLead._id}`, repToken, { method: 'PATCH', body: { contactId: String(foreignContact._id) } })).response.status, 404);
    assert.equal((await request(origin, `/${ownLead._id}`, repToken, { method: 'PATCH', body: { companyId: String(otherCompany._id) } })).response.status, 400);
    assert.equal((await request(origin, `/${ownLead._id}`, repToken, { method: 'PATCH', body: { assignedTo: String(otherRep._id) } })).response.status, 400);
    assert.equal((await request(origin, `/${otherLead._id}`, repToken, { method: 'PATCH', body: { title: 'Denied' } })).response.status, 404);
    assert.equal((await request(origin, `/${archivedLead._id}`, managerToken, { method: 'PATCH', body: { title: 'Archived write' } })).response.status, 404);

    assert.equal((await request(origin, `/${ownLead._id}/assignment`, repToken, { method: 'PATCH', body: { assignedTo: String(otherRep._id) } })).response.status, 403);
    assert.equal((await request(origin, `/${ownLead._id}/assignment`, adminToken, { method: 'PATCH', body: { assignedTo: String(admin._id) } })).response.status, 400);
    const assignment = await request(origin, `/${ownLead._id}/assignment`, adminToken, { method: 'PATCH', body: { assignedTo: String(otherRep._id) } });
    assert.equal(assignment.response.status, 200);
    assert.equal(assignment.payload.data.lead.assignedTo.id, String(otherRep._id));

    const note = await request(origin, `/${ownLead._id}/notes`, adminToken, { method: 'POST', body: { text: '  Call next week  ' } });
    assert.equal(note.response.status, 201);
    assert.deepEqual(Object.keys(note.payload.data.note).sort(), ['author', 'createdAt', 'text']);
    assert.equal(note.payload.data.note.text, 'Call next week');
    assert.equal(note.payload.data.note.author.id, String(admin._id));
    assert.deepEqual(Object.keys(note.payload.data.note.author).sort(), ['firstName', 'id', 'lastName']);
    assert.equal(appendLeadNoteSchema.safeParse({ text: 'Safe', author: String(rep._id) }).success, false);
    assert.equal(appendLeadNoteSchema.safeParse({ text: 'Safe', createdAt: new Date().toISOString() }).success, false);
    assert.equal((await request(origin, `/${otherLead._id}/notes`, repToken, { method: 'POST', body: { text: 'no' } })).response.status, 404);
    assert.equal((await request(origin, `/${ownLead._id}/notes`, marketingToken, { method: 'POST', body: { text: 'no' } })).response.status, 403);
    ownLead.notes = Array.from({ length: 100 }, (_, index) => ({ text: `Existing ${index}`, author: manager._id, createdAt: new Date() }));
    const full = await request(origin, `/${ownLead._id}/notes`, adminToken, { method: 'POST', body: { text: 'At cap' } });
    assert.equal(full.response.status, 409);
    assert.equal(full.payload.error.code, 'LEAD_NOTE_LIMIT_REACHED');
    assert.equal(ownLead.notes.length, 100);

    const list = await request(origin, '/?search=Example&sortBy=title&sortOrder=asc&limit=1', adminToken);
    assert.equal(list.response.status, 200);
    assert.equal(list.payload.data.items.length, 1);
    assert.equal(list.payload.data.pagination.limit, 1);
    assert.equal((await request(origin, '/?assignedTo=bad', adminToken)).response.status, 400);
  });
});

test('Lead listing keeps Sales Representative ownership when filters are supplied', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const other = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: rep._id });
  const own = makeLead({ companyId: company._id, assignedTo: rep._id });
  const stolen = makeLead({ companyId: company._id, assignedTo: other._id });
  const models = makeModels({ users: [rep, other], companies: [company], leads: [own, stolen] });
  const service = createLeadService({ ...models, startSession: makeSessionFactory() });
  const result = await service.list({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, {
    page: 1, limit: 25, sortBy: 'updatedAt', sortOrder: 'desc', assignedTo: String(other._id),
  });
  assert.equal(result.items.length, 0);
  const ownResult = await service.list({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, {
    page: 1, limit: 25, sortBy: 'updatedAt', sortOrder: 'desc', assignedTo: String(rep._id),
  });
  assert.deepEqual(ownResult.items.map((lead) => lead.id), [String(own._id)]);
});

test('Lead search treats regex metacharacters as literal text and database filters stay scoped', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const company = makeCompany();
  const literal = makeLead({ title: 'Opportunity .* literal', companyId: company._id });
  const broad = makeLead({ title: 'Opportunity anything literal', companyId: company._id });
  const otherCompany = makeCompany();
  const outside = makeLead({ title: 'Opportunity .* literal', companyId: otherCompany._id });
  const models = makeModels({ users: [admin], companies: [company, otherCompany], leads: [literal, broad, outside] });
  const service = createLeadService({ ...models, startSession: makeSessionFactory() });
  const result = await service.list({ userId: String(admin._id), role: ROLES.ADMIN }, {
    page: 1, limit: 25, sortBy: 'title', sortOrder: 'asc', search: '.*', companyId: String(company._id),
  });
  assert.deepEqual(result.items.map((row) => row.id), [String(literal._id)]);
});

test('Lead write transactions guard active Company and persist their writes together', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: rep._id });
  const lead = makeLead({ companyId: company._id, assignedTo: rep._id });
  const models = makeModels({ users: [admin, rep], companies: [company], leads: [lead] });
  const startSession = makeSessionFactory();
  const service = createLeadService({ ...models, startSession });
  const updated = await service.update({ userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE }, String(lead._id), { title: 'Saved' });
  assert.equal(updated.title, 'Saved');
  assert.equal(company.__v, 1);
  assert.equal(lead.title, 'Saved');
  assert.equal(startSession.sessions[0].ended, true);
});

test('Lead creation prepares a safe assignee DTO inside the transaction', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: rep._id });
  const leads = [];
  const models = makeModels({ users: [rep], companies: [company], leads });
  const startSession = makeSessionFactory();
  const originalFindOne = models.UserModel.findOne;
  let assigneeLookupInTransaction = false;
  models.UserModel.findOne = (filter) => {
    const query = originalFindOne(filter);
    const originalExec = query.exec.bind(query);
    query.exec = async () => {
      assert.equal(query.sessionValue, startSession.sessions[0]);
      assert.equal(query.sessionValue.inTransaction, true);
      assigneeLookupInTransaction = true;
      return originalExec();
    };
    return query;
  };
  let postCommitUserListLookups = 0;
  models.UserModel.find = () => {
    postCommitUserListLookups += 1;
    throw new Error('Unexpected post-commit User lookup');
  };
  const service = createLeadService({ ...models, startSession });

  const result = await service.create(
    { userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE },
    { title: 'Renewal opportunity', companyId: String(company._id), status: 'New' },
  );

  assert.equal(assigneeLookupInTransaction, true);
  assert.equal(postCommitUserListLookups, 0);
  assert.equal(startSession.sessions[0].inTransaction, false);
  assert.equal(startSession.sessions[0].ended, true);
  assert.equal(leads.length, 1);
  assert.deepEqual(result.assignedTo, {
    id: String(rep._id), firstName: rep.firstName, lastName: rep.lastName,
  });
  assert.deepEqual(Object.keys(result).sort(), [
    'assignedTo', 'createdAt', 'id', 'notes', 'status', 'title', 'updatedAt', 'companyId',
  ].sort());
  assert.equal(Object.hasOwn(result, 'createdBy'), false);
  assert.equal(Object.hasOwn(result.assignedTo, 'email'), false);
  assert.equal(Object.hasOwn(result.assignedTo, 'passwordHash'), false);
});

test('Lead DTO preparation failure aborts staged Company and Lead writes', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  Object.defineProperty(rep, 'firstName', {
    configurable: true,
    get() { throw new Error('Assignee display data unavailable'); },
  });
  const company = makeCompany({ assignedTo: rep._id });
  const leads = [];
  const models = makeModels({ users: [rep], companies: [company], leads });
  const startSession = makeSessionFactory();
  const service = createLeadService({ ...models, startSession });

  await assert.rejects(service.create(
    { userId: String(rep._id), role: ROLES.SALES_REPRESENTATIVE },
    { title: 'Renewal opportunity', companyId: String(company._id), status: 'New' },
  ), /Assignee display data unavailable/);

  assert.equal(startSession.sessions[0].ended, true);
  assert.equal(startSession.sessions[0].inTransaction, false);
  assert.equal(company.__v, 0);
  assert.equal(leads.length, 0);
});
