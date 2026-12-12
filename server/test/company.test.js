import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createCompanyService } from '../src/services/companyService.js';
import {
  assignCompanySchema,
  createCompanySchema,
  listCompaniesQuerySchema,
  updateCompanySchema,
} from '../src/validation/companySchemas.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const secret = 'company-test-secret-long-enough-for-hmac-sha256';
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
  return value && typeof value === 'object' ? String(value._id ?? value.id) : value == null ? null : String(value);
}

function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((part) => matches(row, part));
    const actual = key === '_id' ? idOf(row._id) : key === 'assignedTo' ? idOf(row.assignedTo) : row[key];
    if (expected instanceof RegExp) return typeof actual === 'string' && expected.test(actual);
    if (expected && typeof expected === 'object' && '$in' in expected) {
      return expected.$in.map(idOf).includes(idOf(actual));
    }
    return idOf(actual) === idOf(expected);
  });
}

class FakeQuery {
  constructor(run) {
    this.run = run;
    this.sortSpec = null;
    this.offset = 0;
    this.maximum = Infinity;
  }
  select() { return this; }
  lean() { return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(value) { this.offset = value; return this; }
  limit(value) { this.maximum = value; return this; }
  exec() {
    let value = this.run();
    if (Array.isArray(value)) {
      if (this.sortSpec) {
        const sortEntries = Object.entries(this.sortSpec);
        value = [...value].sort((left, right) => {
          for (const [field, direction] of sortEntries) {
            const a = idOf(left[field]) ?? '';
            const b = idOf(right[field]) ?? '';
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
    find(filter) {
      return new FakeQuery(() => users.filter((user) => matches(user, filter)));
    },
    countDocuments(filter) { return Promise.resolve(users.filter((user) => matches(user, filter)).length); },
  };
}

function makeCompany(data = {}) {
  const now = new Date('2026-12-08T12:00:00.000Z');
  return {
    _id: data._id ?? new mongoose.Types.ObjectId(),
    name: data.name ?? 'Acme Corporation',
    website: data.website,
    industry: data.industry,
    location: data.location,
    employeeCount: data.employeeCount,
    annualRevenue: data.annualRevenue,
    companySize: data.companySize,
    status: data.status ?? 'Prospect',
    intentScore: data.intentScore ?? 0,
    intentClassification: data.intentClassification ?? 'Low',
    assignedTo: data.assignedTo,
    createdBy: data.createdBy,
    isArchived: data.isArchived ?? false,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
    ...data,
  };
}

function applyUpdate(row, update) {
  for (const [key, value] of Object.entries(update.$set || {})) {
    if (key.startsWith('location.')) {
      row.location ??= {};
      row.location[key.slice('location.'.length)] = value;
    } else row[key] = value;
  }
  for (const key of Object.keys(update.$unset || {})) {
    if (key.startsWith('location.')) {
      if (row.location) delete row.location[key.slice('location.'.length)];
    } else delete row[key];
  }
  row.updatedAt = new Date('2026-12-08T12:01:00.000Z');
  return row;
}

function makeCompanyModel(rows = []) {
  return {
    rows,
    async create(data) {
      const row = makeCompany(data);
      rows.push(row);
      return row;
    },
    find(filter) { return new FakeQuery(() => rows.filter((row) => matches(row, filter))); },
    findOne(filter) { return new FakeQuery(() => rows.find((row) => matches(row, filter)) || null); },
    countDocuments(filter) { return Promise.resolve(rows.filter((row) => matches(row, filter)).length); },
    findOneAndUpdate(filter, update) {
      return new FakeQuery(() => {
        const row = rows.find((candidate) => matches(candidate, filter));
        return row ? applyUpdate(row, update) : null;
      });
    },
  };
}

function authToken(user) {
  return issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
}

async function withServer(users, CompanyModel, callback) {
  const UserModel = makeUserModel(users);
  const app = createApp({
    config,
    logger: silentLogger,
    authDependencies: { UserModel },
    companyDependencies: { CompanyModel, UserModel },
    userDependencies: { UserModel },
  });
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    return await callback(origin, users.map((user) => authToken(user)));
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

function bearer(token) { return { authorization: `Bearer ${token}` }; }

async function request(origin, path, token, options = {}) {
  return fetch(`${origin}/api/v1/companies${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? bearer(token) : {}),
      ...options.headers,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

test('company Zod schemas enforce field limits, enums, URL normalization and protected fields', () => {
  const base = { name: '  Northstar  ' };
  const parsed = createCompanySchema.parse({
    ...base,
    website: '  HTTPS://Example.COM:443/path?q=1#section  ',
    industry: '  Technology  ',
    location: { city: ' Seattle ', country: 'US' },
    employeeCount: 0,
    annualRevenue: 0,
    companySize: 'Small',
    status: 'Prospect',
  });
  assert.equal(parsed.name, 'Northstar');
  assert.equal(parsed.website, 'https://example.com/path?q=1');
  assert.equal(parsed.industry, 'Technology');
  assert.equal(createCompanySchema.safeParse({ name: 'x'.repeat(201) }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', industry: 'i'.repeat(101) }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', location: { city: 'c'.repeat(101) } }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', website: 'ftp://example.test' }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', website: 'https://user:pass@example.test' }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: ' ' }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: null }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', isArchived: true }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', createdBy: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(createCompanySchema.safeParse({ name: 'x', intentScore: 5 }).success, false);
  assert.equal(updateCompanySchema.safeParse({ name: '  ' }).success, false);
  assert.equal(updateCompanySchema.safeParse({ name: null }).success, false);
  assert.deepEqual(updateCompanySchema.parse({ website: null }), { website: null });
  assert.deepEqual(updateCompanySchema.parse({ industry: '  ' }), { industry: null });
  assert.equal(updateCompanySchema.safeParse({}).success, false);
  assert.equal(assignCompanySchema.safeParse({ assignedTo: null }).success, true);
});

test('all company endpoints require a verified bearer token and role gates run before handlers', async () => {
  const user = makeUser(ROLES.ADMIN);
  await withServer([user], makeCompanyModel(), async (origin) => {
    const paths = [
      ['GET', '/'], ['POST', '/'], ['GET', `/${new mongoose.Types.ObjectId()}`],
      ['PATCH', `/${new mongoose.Types.ObjectId()}`], ['PATCH', `/${new mongoose.Types.ObjectId()}/assignment`],
      ['POST', `/${new mongoose.Types.ObjectId()}/archive`],
    ];
    for (const [method, path] of paths) {
      const response = await request(origin, path, null, { method, body: method === 'GET' ? undefined : {} });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });
});

test('Admin and Sales Manager can create, read, edit, assign, unassign and archive idempotently', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep1 = makeUser(ROLES.SALES_REPRESENTATIVE);
  const rep2 = makeUser(ROLES.SALES_REPRESENTATIVE);
  const users = [admin, manager, rep1, rep2];
  const CompanyModel = makeCompanyModel();
  await withServer(users, CompanyModel, async (origin, tokens) => {
    const created = await request(origin, '/', tokens[0], {
      method: 'POST', body: { name: ' Acme ', website: 'https://example.test/#remove', assignedTo: String(rep1._id) },
    });
    assert.equal(created.status, 201);
    const createdBody = await created.json();
    const companyId = createdBody.data.company.id;
    assert.equal(createdBody.data.company.name, 'Acme');
    assert.deepEqual(createdBody.data.company.assignedTo, {
      id: String(rep1._id), firstName: rep1.firstName, lastName: rep1.lastName,
    });
    assert.equal(createdBody.data.company.createdBy, String(admin._id));
    assert.equal(JSON.stringify(createdBody).includes('passwordHash'), false);

    const get = await request(origin, `/${companyId}`, tokens[1]);
    assert.equal(get.status, 200);
    const edited = await request(origin, `/${companyId}`, tokens[1], {
      method: 'PATCH', body: { name: 'Updated', status: 'Customer', industry: '  ' },
    });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).data.company.status, 'Customer');
    assert.equal(CompanyModel.rows[0].industry, undefined);

    const assigned = await request(origin, `/${companyId}/assignment`, tokens[1], {
      method: 'PATCH', body: { assignedTo: String(rep2._id) },
    });
    assert.equal(assigned.status, 200);
    assert.equal((await assigned.json()).data.company.assignedTo.id, String(rep2._id));
    const unassigned = await request(origin, `/${companyId}/assignment`, tokens[1], {
      method: 'PATCH', body: { assignedTo: null },
    });
    assert.equal(unassigned.status, 200);
    assert.equal((await unassigned.json()).data.company.assignedTo, null);

    const archived = await request(origin, `/${companyId}/archive`, tokens[0], { method: 'POST' });
    assert.equal(archived.status, 200);
    const archivedAgain = await request(origin, `/${companyId}/archive`, tokens[0], { method: 'POST' });
    assert.equal(archivedAgain.status, 200);
    assert.equal(CompanyModel.rows.length, 1);
    assert.equal(CompanyModel.rows[0].isArchived, true);
    const archivedList = await request(origin, '/?isArchived=true', tokens[1]);
    assert.equal(archivedList.status, 200);
    assert.equal((await archivedList.json()).data.items.length, 1);
  });
});

test('Sales Representatives are database-scoped, self-assigned on create, and cannot mutate protected fields', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const otherRep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const admin = makeUser(ROLES.ADMIN);
  const owned = makeCompany({ assignedTo: rep._id, createdBy: admin._id, name: 'Owned' });
  const other = makeCompany({ assignedTo: otherRep._id, createdBy: admin._id, name: 'Other' });
  const CompanyModel = makeCompanyModel([owned, other]);
  await withServer([rep, otherRep, admin], CompanyModel, async (origin, tokens) => {
    const list = await request(origin, '/', tokens[0]);
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).data.items.map((company) => company.name), ['Owned']);
    const otherRead = await request(origin, `/${other._id}`, tokens[0]);
    assert.equal(otherRead.status, 404);
    const otherEdit = await request(origin, `/${other._id}`, tokens[0], { method: 'PATCH', body: { name: 'Hijacked' } });
    assert.equal(otherEdit.status, 404);
    const ownEdit = await request(origin, `/${owned._id}`, tokens[0], { method: 'PATCH', body: { name: 'Owner Edit' } });
    assert.equal(ownEdit.status, 200);

    const create = await request(origin, '/', tokens[0], { method: 'POST', body: { name: 'Rep-created' } });
    assert.equal(create.status, 201);
    assert.equal(String(CompanyModel.rows.at(-1).assignedTo), String(rep._id));
    assert.equal(String(CompanyModel.rows.at(-1).createdBy), String(rep._id));
    assert.equal(Object.hasOwn((await create.json()).data.company, 'createdBy'), false);
    const spoofAssignment = await request(origin, '/', tokens[0], {
      method: 'POST', body: { name: 'No spoof', assignedTo: String(otherRep._id) },
    });
    assert.equal(spoofAssignment.status, 400);
    const protectedPatch = await request(origin, `/${owned._id}`, tokens[0], {
      method: 'PATCH', body: { assignedTo: String(otherRep._id) },
    });
    assert.equal(protectedPatch.status, 400);
    const archive = await request(origin, `/${owned._id}/archive`, tokens[0], { method: 'POST' });
    assert.equal(archive.status, 403);
    const archivedList = await request(origin, '/?isArchived=true', tokens[0]);
    assert.equal(archivedList.status, 403);
  });
});

test('Marketing Manager receives only the approved DTO and cannot write', async () => {
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const admin = makeUser(ROLES.ADMIN);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({
    assignedTo: rep._id, createdBy: admin._id, annualRevenue: 500000, employeeCount: 250,
    intentScore: 91, intentClassification: 'High', isArchived: false,
  });
  const CompanyModel = makeCompanyModel([company]);
  await withServer([marketing, admin, rep], CompanyModel, async (origin, tokens) => {
    const response = await request(origin, '/', tokens[0]);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(Object.keys(body.data.items[0]).sort(), [
      'companySize', 'id', 'industry', 'location', 'name', 'status', 'website',
    ]);
    for (const path of ['/', `/${company._id}`]) {
      const read = path === '/' ? body : await (await request(origin, path, tokens[0])).json();
      assert.equal(JSON.stringify(read).includes('assignedTo'), false);
      assert.equal(JSON.stringify(read).includes('annualRevenue'), false);
      assert.equal(JSON.stringify(read).includes('intentScore'), false);
      assert.equal(JSON.stringify(read).includes('passwordHash'), false);
    }
    assert.equal((await request(origin, '/', tokens[0], { method: 'POST', body: { name: 'No' } })).status, 403);
    assert.equal((await request(origin, `/${company._id}`, tokens[0], { method: 'PATCH', body: { name: 'No' } })).status, 403);
    assert.equal((await request(origin, `/${company._id}/assignment`, tokens[0], { method: 'PATCH', body: { assignedTo: null } })).status, 403);
    assert.equal((await request(origin, `/${company._id}/archive`, tokens[0], { method: 'POST' })).status, 403);
    company.isArchived = true;
    assert.equal((await request(origin, `/${company._id}`, tokens[0])).status, 404);
  });
});

test('only active Sales Representatives can be assigned and archived companies cannot be reassigned', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const inactiveRep = makeUser(ROLES.SALES_REPRESENTATIVE, { isActive: false });
  const managerUser = makeUser(ROLES.SALES_MANAGER);
  const company = makeCompany({ createdBy: admin._id });
  const archived = makeCompany({ createdBy: admin._id, isArchived: true });
  const CompanyModel = makeCompanyModel([company, archived]);
  await withServer([admin, inactiveRep, managerUser], CompanyModel, async (origin, tokens) => {
    const invalid = await request(origin, `/${company._id}/assignment`, tokens[0], {
      method: 'PATCH', body: { assignedTo: String(inactiveRep._id) },
    });
    assert.equal(invalid.status, 400);
    const wrongRole = await request(origin, `/${company._id}/assignment`, tokens[0], {
      method: 'PATCH', body: { assignedTo: String(managerUser._id) },
    });
    assert.equal(wrongRole.status, 400);
    const archivedAssignment = await request(origin, `/${archived._id}/assignment`, tokens[0], {
      method: 'PATCH', body: { assignedTo: String(managerUser._id) },
    });
    assert.equal(archivedAssignment.status, 404);
  });
});

test('list filters, literal search, pagination, sorting and limits are applied in the service query', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const rows = [
    makeCompany({ name: 'Zeta foo.*', industry: 'Tech', status: 'Customer' }),
    makeCompany({ name: 'Alpha fooXXX', industry: 'Tech', status: 'Prospect' }),
    makeCompany({ name: 'Beta', industry: 'Finance', status: 'Prospect' }),
  ];
  const CompanyModel = makeCompanyModel(rows);
  const service = createCompanyService({ CompanyModel, UserModel: makeUserModel([admin]) });
  const parsed = listCompaniesQuerySchema.parse({
    page: '1', limit: '1', search: 'foo.*', industry: 'Tech', sortBy: 'name', sortOrder: 'asc',
  });
  const result = await service.list({ userId: String(admin._id), role: admin.role }, parsed);
  assert.deepEqual(result.items.map((item) => item.name), ['Zeta foo.*']);
  assert.deepEqual(result.pagination, { page: 1, limit: 1, totalItems: 1, totalPages: 1 });
  assert.equal(listCompaniesQuerySchema.safeParse({ search: 'x'.repeat(101) }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ search: `${'x'.repeat(100)} ` }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ limit: '101' }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ page: '9007199254740991', limit: '100' }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ sortBy: 'passwordHash' }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ sortOrder: 'random' }).success, false);
  assert.equal(listCompaniesQuerySchema.safeParse({ search: { $regex: '.*' } }).success, false);
});

test('out-of-scope and unknown company IDs share the safe 404 JSON envelope', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const owner = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: owner._id });
  await withServer([rep, owner], makeCompanyModel([company]), async (origin, tokens) => {
    const outOfScope = await request(origin, `/${company._id}`, tokens[0]);
    const missing = await request(origin, `/${new mongoose.Types.ObjectId()}`, tokens[0]);
    assert.equal(outOfScope.status, 404);
    assert.equal(missing.status, 404);
    const outOfScopeBody = await outOfScope.json();
    const missingBody = await missing.json();
    assert.deepEqual(outOfScopeBody, missingBody);
    assert.deepEqual(missingBody, {
      success: false,
      error: { code: 'COMPANY_NOT_FOUND', message: 'Company not found' },
    });
  });
});

test('Sales Representatives cannot call the dedicated company assignment endpoint', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const company = makeCompany({ assignedTo: rep._id });
  await withServer([rep], makeCompanyModel([company]), async (origin, tokens) => {
    const response = await fetch(`${origin}/api/v1/companies/${company._id}/assignment`, {
      method: 'PATCH',
      headers: { ...bearer(tokens[0]), 'content-type': 'application/json' },
      body: JSON.stringify({ assignedTo: String(rep._id) }),
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      success: false,
      error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
    });
  });
});

test('Marketing Managers cannot request archived companies or ownership-filtered lists', async () => {
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const archived = makeCompany({ assignedTo: rep._id, isArchived: true });
  await withServer([marketing, rep], makeCompanyModel([archived]), async (origin, tokens) => {
    const archivedList = await fetch(`${origin}/api/v1/companies?isArchived=true`, { headers: bearer(tokens[0]) });
    assert.equal(archivedList.status, 403);
    const ownershipFilter = await fetch(`${origin}/api/v1/companies?assignedTo=${rep._id}`, { headers: bearer(tokens[0]) });
    assert.equal(ownershipFilter.status, 403);
    const archivedDetail = await fetch(`${origin}/api/v1/companies/${archived._id}`, { headers: bearer(tokens[0]) });
    assert.equal(archivedDetail.status, 404);
  });
});

test('Company write authorization is explicit for every role and write endpoint', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const users = [admin, manager, rep, marketing];
  const CompanyModel = makeCompanyModel();
  await withServer(users, CompanyModel, async (origin, tokens) => {
    const createdIds = [];
    for (const [index, role] of allRoles.entries()) {
      const response = await request(origin, '/', tokens[index], { method: 'POST', body: { name: `Created by ${role}` } });
      assert.equal(response.status, role === ROLES.MARKETING_MANAGER ? 403 : 201, `${role} create`);
      if (response.status === 201) createdIds.push((await response.json()).data.company.id);
    }

    const ownedCompany = CompanyModel.rows.find((row) => String(row.assignedTo) === String(rep._id));
    for (const [index, role] of allRoles.entries()) {
      const response = await request(origin, `/${ownedCompany._id}`, tokens[index], {
        method: 'PATCH', body: { name: `Edited by ${role}` },
      });
      assert.equal(response.status, role === ROLES.MARKETING_MANAGER ? 403 : 200, `${role} edit`);
    }

    for (const [index, role] of allRoles.entries()) {
      const response = await request(origin, `/${ownedCompany._id}/assignment`, tokens[index], {
        method: 'PATCH', body: { assignedTo: String(rep._id) },
      });
      assert.equal(response.status, [ROLES.ADMIN, ROLES.SALES_MANAGER].includes(role) ? 200 : 403, `${role} assignment`);
    }

    for (const [index, role] of allRoles.entries()) {
      const response = await request(origin, `/${ownedCompany._id}/archive`, tokens[index], { method: 'POST' });
      assert.equal(response.status, [ROLES.ADMIN, ROLES.SALES_MANAGER].includes(role) ? 200 : 403, `${role} archive`);
    }
    assert.ok(createdIds.length === 3);
  });
});

test('eligible Sales Representative directory is protected, filtered, projected and paginated', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const repA = makeUser(ROLES.SALES_REPRESENTATIVE, { firstName: 'Avery', lastName: 'Zed' });
  const repB = makeUser(ROLES.SALES_REPRESENTATIVE, { firstName: 'Blair', lastName: 'Young' });
  const repC = makeUser(ROLES.SALES_REPRESENTATIVE, { firstName: 'Casey', lastName: 'Xenon' });
  const repTie1 = makeUser(ROLES.SALES_REPRESENTATIVE, {
    _id: new mongoose.Types.ObjectId('000000000000000000000001'), firstName: 'Drew', lastName: 'Same',
  });
  const repTie2 = makeUser(ROLES.SALES_REPRESENTATIVE, {
    _id: new mongoose.Types.ObjectId('000000000000000000000002'), firstName: 'Drew', lastName: 'Same',
  });
  const inactiveRep = makeUser(ROLES.SALES_REPRESENTATIVE, { firstName: 'Inactive', isActive: false });
  const inactiveRole = makeUser(ROLES.SALES_MANAGER, { firstName: 'Manager', isActive: true });
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const users = [admin, manager, repA, repB, repC, repTie2, repTie1, inactiveRep, inactiveRole, marketing];
  await withServer(users, makeCompanyModel(), async (origin, tokens) => {
    const endpoint = `${origin}/api/v1/users/eligible-sales-representatives`;
    assert.equal((await fetch(endpoint)).status, 401);
    for (const index of [0, 1]) {
      const firstPage = await fetch(`${endpoint}?limit=2`, { headers: bearer(tokens[index]) });
      assert.equal(firstPage.status, 200);
      const payload = await firstPage.json();
      assert.deepEqual(payload.data.items.map((item) => item.firstName), ['Avery', 'Blair']);
      assert.deepEqual(payload.data.pagination, { page: 1, limit: 2, totalItems: 5, totalPages: 3 });
      for (const item of payload.data.items) assert.deepEqual(Object.keys(item).sort(), ['firstName', 'id', 'lastName']);
      assert.equal(JSON.stringify(payload).includes('passwordHash'), false);
      assert.equal(JSON.stringify(payload).includes('email'), false);
      assert.equal(JSON.stringify(payload).includes('role'), false);

      const secondPage = await fetch(`${endpoint}?page=2&limit=2`, { headers: bearer(tokens[index]) });
      const secondPagePayload = await secondPage.json();
      assert.deepEqual(secondPagePayload.data.items.map((item) => item.firstName), ['Casey', 'Drew']);
      assert.equal(secondPagePayload.data.items[1].id, String(repTie1._id));
      const thirdPage = await fetch(`${endpoint}?page=3&limit=2`, { headers: bearer(tokens[index]) });
      assert.equal((await thirdPage.json()).data.items[0].id, String(repTie2._id));
      const defaults = await fetch(endpoint, { headers: bearer(tokens[index]) });
      assert.deepEqual((await defaults.json()).data.pagination, { page: 1, limit: 25, totalItems: 5, totalPages: 1 });
    }
    for (const index of [2, 9]) {
      const denied = await fetch(endpoint, { headers: bearer(tokens[index]) });
      assert.equal(denied.status, 403);
    }
    for (const query of ['?limit=101', '?page=0', '?page=1&unexpected=yes']) {
      const invalid = await fetch(`${endpoint}${query}`, { headers: bearer(tokens[0]) });
      assert.equal(invalid.status, 400);
    }
  });
});
