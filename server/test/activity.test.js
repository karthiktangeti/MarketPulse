import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';
import { listActivitiesQuerySchema } from '../src/validation/activitySchemas.js';

const secret = 'activity-test-secret-long-enough-for-hmac-sha256';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const silentLogger = { info() {}, warn() {}, error() {} };

function id() { return new mongoose.Types.ObjectId(); }
function sameId(left, right) { return left != null && right != null && String(left._id ?? left) === String(right._id ?? right); }

function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = key === '_id' ? row._id : key.includes('.')
      ? key.split('.').reduce((value, part) => value?.[part], row)
      : row[key];
    if (expected && typeof expected === 'object' && !mongoose.isValidObjectId(expected)
      && ('$gte' in expected || '$lte' in expected || '$exists' in expected)) {
      if ('$gte' in expected && actual < expected.$gte) return false;
      if ('$lte' in expected && actual > expected.$lte) return false;
      if ('$exists' in expected && Boolean(actual !== undefined) !== expected.$exists) return false;
      return true;
    }
    return sameId(actual, expected);
  });
}

function evaluatePipeline(rows, pipeline, companies) {
  let current = [...rows];
  for (const stage of pipeline) {
    if (stage.$match) current = current.filter((row) => matches(row, stage.$match));
    if (stage.$lookup) {
      const lookup = stage.$lookup;
      current = current.map((row) => {
        const related = companies.filter((company) => {
          if (!sameId(company._id, row.companyId)) return false;
          const companyMatch = lookup.pipeline[0].$match;
          if (company[Object.keys(companyMatch).find((key) => key !== '$expr')] !== false) return false;
          if (companyMatch.assignedTo && !sameId(company.assignedTo, companyMatch.assignedTo)) return false;
          return true;
        });
        return { ...row, [lookup.as]: related };
      });
    }
    if (stage.$facet) {
      const facet = stage.$facet;
      const items = [...current];
      const sort = facet.items.find((item) => item.$sort)?.$sort;
      if (sort) items.sort((left, right) => {
        for (const [field, direction] of Object.entries(sort)) {
          const a = left[field] instanceof Date ? left[field].getTime() : String(left[field] ?? '');
          const b = right[field] instanceof Date ? right[field].getTime() : String(right[field] ?? '');
          if (a !== b) return (a < b ? -1 : 1) * direction;
        }
        return 0;
      });
      const skip = facet.items.find((item) => item.$skip)?.$skip ?? 0;
      const limit = facet.items.find((item) => item.$limit)?.$limit ?? items.length;
      return [{ items: items.slice(skip, skip + limit), total: current.length ? [{ count: current.length }] : [] }];
    }
    if (stage.$limit) current = current.slice(0, stage.$limit);
  }
  return current;
}

function makeActivityModel(rows, companies, operations) {
  return {
    collection: { name: 'activities' },
    aggregate(pipeline) {
      operations.push(pipeline);
      return { exec: async () => evaluatePipeline(rows, pipeline, companies) };
    },
  };
}

function makeCompanyModel(companies) { return { collection: { name: 'companies' } }; }

function makeUser(role) {
  return { _id: id(), role, isActive: true };
}

function makeActivity({ companyId = null, occurredAt = new Date('2026-12-08T12:00:00.000Z'), eventType = 'homepage_visit', page = '/', suffix = '' } = {}) {
  return {
    _id: id(),
    ...(companyId ? { companyId } : {}),
    visitorId: `visitor-secret-${suffix}`,
    sessionId: `session-secret-${suffix}`,
    eventId: `event-secret-${suffix}`,
    metadata: { _system: { fingerprint: 'secret-fingerprint', provenance: 'simulated' } },
    eventType,
    page,
    occurredAt,
    createdAt: new Date(),
  };
}

function tokenFor(user) { return issueAccessToken(user._id, { secret, expiresInSeconds: 900 }); }
function bearer(token) { return { authorization: `Bearer ${token}` }; }

async function withServer(users, rows, companies, callback) {
  const operations = [];
  const UserModel = { findById: async (userId) => users.find((user) => String(user._id) === String(userId)) ?? null };
  const app = createApp({
    config,
    logger: silentLogger,
    authDependencies: { UserModel },
    activityDependencies: {
      ActivityModel: makeActivityModel(rows, companies, operations),
      CompanyModel: makeCompanyModel(companies),
    },
  });
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try { return await callback(origin, users.map((user) => tokenFor(user)), operations); }
  finally { if (server.listening) await new Promise((resolve) => server.close(resolve)); }
}

async function call(origin, path, token) {
  return fetch(`${origin}/api/v1/activities${path}`, { headers: token ? bearer(token) : {} });
}

test('Activity reads require authentication and validate detail IDs', async () => {
  const admin = makeUser(ROLES.ADMIN);
  await withServer([admin], [], [], async (origin) => {
    assert.equal((await call(origin, '')).status, 401);
    assert.equal((await call(origin, `/${'not-an-id'}`, tokenFor(admin))).status, 400);
  });
});

test('Admin and Sales Manager can read all Companies, archived Companies, and visitor-only Activity', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const manager = makeUser(ROLES.SALES_MANAGER);
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const activeCompany = { _id: id(), isArchived: false, assignedTo: rep._id };
  const archivedCompany = { _id: id(), isArchived: true, assignedTo: id() };
  const rows = [
    makeActivity({ companyId: activeCompany._id, suffix: 'active' }),
    makeActivity({ companyId: archivedCompany._id, suffix: 'archived' }),
    makeActivity({ suffix: 'visitor' }),
  ];
  await withServer([admin, manager], rows, [activeCompany, archivedCompany], async (origin, tokens, operations) => {
    for (const token of tokens) {
      const response = await call(origin, '', token);
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.data.pagination.totalItems, 3);
      assert.equal(payload.data.items.find((item) => item.id === String(rows[0]._id)).companyId, String(rows[0].companyId));
      assert.equal(payload.data.items.find((item) => item.id === String(rows[2]._id)).companyId, null);
      assert.deepEqual(Object.keys(payload.data.items[0]).sort(), ['companyId', 'eventType', 'id', 'occurredAt', 'page']);
    }
    assert.equal(operations.length, 2);
    assert.equal(operations.some((pipeline) => pipeline.some((stage) => stage.$lookup)), false);
  });
});

test('Sales Representatives see only assigned active Company Activity and cannot query around scope', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const other = makeUser(ROLES.SALES_REPRESENTATIVE);
  const assigned = { _id: id(), isArchived: false, assignedTo: rep._id };
  const unassigned = { _id: id(), isArchived: false, assignedTo: other._id };
  const archived = { _id: id(), isArchived: true, assignedTo: rep._id };
  const rows = [
    makeActivity({ companyId: assigned._id, suffix: 'assigned' }),
    makeActivity({ companyId: unassigned._id, suffix: 'unassigned' }),
    makeActivity({ companyId: archived._id, suffix: 'archived' }),
    makeActivity({ suffix: 'visitor' }),
  ];
  await withServer([rep], rows, [assigned, unassigned, archived], async (origin, [token], operations) => {
    const response = await call(origin, '', token);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.data.items.map((item) => item.id), [String(rows[0]._id)]);
    assert.equal(operations[0][2].$match['_authorizedCompany.0'].$exists, true);
    const constrainedMatch = operations[0][1].$lookup.pipeline[0].$match;
    assert.equal(constrainedMatch.isArchived, false);
    assert.ok(constrainedMatch.assignedTo instanceof mongoose.Types.ObjectId);
    assert.equal(String(constrainedMatch.assignedTo), String(rep._id));
    const forgedFilter = await call(origin, `?visitorId=visitor-secret`, token);
    assert.equal(forgedFilter.status, 400);
    const otherCompanyFilter = await call(origin, `?companyId=${unassigned._id}`, token);
    assert.deepEqual((await otherCompanyFilter.json()).data.items, []);
  });
});

test('Marketing Manager is limited to active Company Activity and exact restricted DTO', async () => {
  const marketing = makeUser(ROLES.MARKETING_MANAGER);
  const active = { _id: id(), isArchived: false, assignedTo: id() };
  const archived = { _id: id(), isArchived: true, assignedTo: id() };
  const rows = [
    makeActivity({ companyId: active._id, suffix: 'visible' }),
    makeActivity({ companyId: archived._id, suffix: 'hidden' }),
    makeActivity({ suffix: 'visitor' }),
  ];
  await withServer([marketing], rows, [active, archived], async (origin, [token], operations) => {
    const response = await call(origin, '', token);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.pagination.totalItems, 1);
    assert.deepEqual(Object.keys(payload.data.items[0]).sort(), ['companyId', 'eventType', 'id', 'occurredAt', 'page']);
    const json = JSON.stringify(payload);
    for (const secretValue of ['visitor-secret', 'session-secret', 'event-secret', 'fingerprint', 'simulated']) assert.equal(json.includes(secretValue), false);
    const companyMatch = operations[0][1].$lookup.pipeline[0].$match;
    assert.equal(companyMatch.isArchived, false);
    assert.equal(companyMatch.assignedTo, undefined);
    assert.equal((await call(origin, `?companyId=${archived._id}`, token)).status, 200);
    assert.deepEqual((await (await call(origin, `?companyId=${archived._id}`, token)).json()).data.items, []);
    assert.equal((await call(origin, `?visitorId=visitor-secret`, token)).status, 400);
  });
});

test('Activity list supports bounded pagination, stable date ordering, event, Company, and date filters', async () => {
  const admin = makeUser(ROLES.ADMIN);
  const company = { _id: id(), isArchived: false };
  const old = makeActivity({ companyId: company._id, occurredAt: new Date('2026-12-01T00:00:00.000Z'), suffix: 'old' });
  const tieA = makeActivity({ companyId: company._id, occurredAt: new Date('2026-12-05T00:00:00.000Z'), suffix: 'tie-a' });
  const tieB = makeActivity({ companyId: company._id, occurredAt: new Date('2026-12-05T00:00:00.000Z'), suffix: 'tie-b' });
  const laterOtherType = makeActivity({ companyId: company._id, occurredAt: new Date('2026-12-07T00:00:00.000Z'), eventType: 'pricing_page_visit', suffix: 'later' });
  await withServer([admin], [old, tieA, tieB, laterOtherType], [company], async (origin, [token], operations) => {
    const defaultResponse = await call(origin, '', token);
    const defaultPayload = await defaultResponse.json();
    assert.deepEqual(defaultPayload.data.pagination, { page: 1, limit: 25, totalItems: 4, totalPages: 1 });
    assert.equal(operations[0].at(-1).$facet.items[0].$sort._id, -1);
    const tieOrder = defaultPayload.data.items
      .filter((item) => item.occurredAt === tieA.occurredAt.toISOString())
      .map((item) => item.id);
    assert.deepEqual(tieOrder, [String(tieA._id), String(tieB._id)].sort().reverse());
    const filtered = await call(origin, `?page=2&limit=1&eventType=homepage_visit&companyId=${company._id}&from=2026-12-02T00%3A00%3A00.000Z&to=2026-12-06T00%3A00%3A00.000Z`, token);
    const filteredPayload = await filtered.json();
    assert.equal(filteredPayload.data.pagination.totalItems, 2);
    assert.equal(filteredPayload.data.pagination.page, 2);
    const oversized = await call(origin, '?limit=101', token);
    assert.equal(oversized.status, 400);
    assert.equal((await call(origin, '?limit=0', token)).status, 400);
    assert.equal((await call(origin, '?page=-1', token)).status, 400);
    assert.equal((await call(origin, '?eventType=invalid', token)).status, 400);
    assert.equal((await call(origin, '?from=2026-12-06T00%3A00%3A00.000Z&to=2026-12-02T00%3A00%3A00.000Z', token)).status, 400);
    assert.equal((await call(origin, '?sortOrder=sideways', token)).status, 400);
    assert.equal((await call(origin, '?visitorId=x', token)).status, 400);
  });
});

test('Detail reads are scoped in the database pipeline and inaccessible IDs return the same 404', async () => {
  const rep = makeUser(ROLES.SALES_REPRESENTATIVE);
  const assigned = { _id: id(), isArchived: false, assignedTo: rep._id };
  const archived = { _id: id(), isArchived: true, assignedTo: rep._id };
  const visible = makeActivity({ companyId: assigned._id, suffix: 'visible' });
  const hidden = makeActivity({ companyId: archived._id, suffix: 'hidden' });
  await withServer([rep], [visible, hidden], [assigned, archived], async (origin, [token], operations) => {
    const visibleResponse = await call(origin, `/${visible._id}`, token);
    assert.equal(visibleResponse.status, 200);
    assert.deepEqual(Object.keys((await visibleResponse.json()).data.activity).sort(), ['companyId', 'eventType', 'id', 'occurredAt', 'page']);
    const hiddenResponse = await call(origin, `/${hidden._id}`, token);
    const missingResponse = await call(origin, `/${id()}`, token);
    assert.equal(hiddenResponse.status, 404);
    assert.deepEqual(await hiddenResponse.json(), await missingResponse.json());
    assert.equal(operations.at(-1)[2].$match['_authorizedCompany.0'].$exists, true);
  });
});

test('Activity query schema rejects unknown keys and malformed filters', () => {
  assert.equal(listActivitiesQuerySchema.safeParse({ visitorId: 'private' }).success, false);
  assert.equal(listActivitiesQuerySchema.safeParse({ companyId: 'not-an-object-id' }).success, false);
  assert.equal(listActivitiesQuerySchema.safeParse({ from: 'yesterday' }).success, false);
  assert.equal(listActivitiesQuerySchema.safeParse({ limit: '101' }).success, false);
  assert.deepEqual(listActivitiesQuerySchema.parse({}), {
    page: 1, limit: 25, sortBy: 'occurredAt', sortOrder: 'desc',
  });
});
