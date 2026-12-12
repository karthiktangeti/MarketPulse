import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';
import { createCampaignSchema, listCampaignsQuerySchema, updateCampaignSchema } from '../src/validation/campaignSchemas.js';

const secret = 'campaign-test-secret-long-enough-for-hmac-sha256';
const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret });
const id = () => new mongoose.Types.ObjectId();
const same = (left, right) => String(left?._id ?? left?.id ?? left) === String(right?._id ?? right?.id ?? right);

function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some((part) => matches(row, part));
    const actual = row[key];
    if (value instanceof RegExp) return value.test(String(actual ?? ''));
    if (value && typeof value === 'object' && '$in' in value) return value.$in.some((item) => same(item, actual));
    return same(actual, value);
  });
}

class Query {
  constructor(run) { this.run = run; this.offset = 0; this.maximum = Infinity; this.sortSpec = null; }
  select() { return this; }
  lean() { return this; }
  session() { return this; }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(count) { this.offset = count; return this; }
  limit(count) { this.maximum = count; return this; }
  exec() {
    let result = this.run();
    if (Array.isArray(result)) {
      if (this.sortSpec) result = [...result].sort((a, b) => {
        for (const [field, direction] of Object.entries(this.sortSpec)) {
          const left = String(a[field] ?? ''); const right = String(b[field] ?? '');
          if (left !== right) return (left < right ? -1 : 1) * direction;
        }
        return 0;
      });
      result = result.slice(this.offset, this.offset + this.maximum);
    }
    return Promise.resolve(result);
  }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
}

function setup() {
  const users = Object.values(ROLES).map((role) => ({ _id: id(), role, firstName: role, lastName: 'User', isActive: true }));
  const companies = [
    { _id: id(), name: 'Active One', isArchived: false, assignedTo: users[2]._id, status: 'Prospect' },
    { _id: id(), name: 'Active Two', isArchived: false, assignedTo: users[1]._id, status: 'Customer' },
    { _id: id(), name: 'Archived Co', isArchived: true, assignedTo: users[2]._id, status: 'Customer' },
  ];
  const campaigns = [];
  const memberships = [];
  const campaignModel = {
    rows: campaigns,
    async create(docs) {
      const row = { _id: id(), __v: 0, createdAt: new Date(), updatedAt: new Date(), isArchived: false, ...docs[0] };
      campaigns.push(row); return [row];
    },
    find(filter) { return new Query(() => campaigns.filter((row) => matches(row, filter))); },
    findOne(filter) { return new Query(() => campaigns.find((row) => matches(row, filter)) ?? null); },
    countDocuments(filter) { return Promise.resolve(campaigns.filter((row) => matches(row, filter)).length); },
    findOneAndUpdate(filter, update) { return new Query(() => {
      const row = campaigns.find((candidate) => matches(candidate, filter));
      if (!row) return null;
      Object.assign(row, update.$set || {});
      if (update.$inc?.__v) row.__v = (row.__v || 0) + update.$inc.__v;
      for (const key of Object.keys(update.$unset || {})) delete row[key];
      row.updatedAt = new Date(); return row;
    }); },
    async updateOne(filter, update) {
      const row = campaigns.find((candidate) => matches(candidate, filter));
      if (!row) return { matchedCount: 0 };
      if (update.$inc?.__v) row.__v = (row.__v || 0) + update.$inc.__v;
      return { matchedCount: 1 };
    },
  };
  const companyModel = {
    rows: companies,
    find(filter) { return new Query(() => companies.filter((row) => matches(row, filter))); },
    findById(companyId) { return new Query(() => companies.find((row) => same(row._id, companyId)) ?? null); },
    findOne(filter) { return new Query(() => companies.find((row) => matches(row, filter)) ?? null); },
    exists(filter) { return Promise.resolve(companies.some((row) => matches(row, filter))); },
    async updateOne(filter, update) {
      const row = companies.find((candidate) => matches(candidate, filter));
      if (!row) return { matchedCount: 0 };
      if (update.$inc?.__v) row.__v = (row.__v || 0) + update.$inc.__v;
      return { matchedCount: 1 };
    },
  };
  const accountModel = {
    rows: memberships,
    distinct(field, filter) { return Promise.resolve([...new Set(memberships.filter((row) => matches(row, filter)).map((row) => row[field]))]); },
    exists(filter) { return Promise.resolve(memberships.some((row) => matches(row, filter))); },
    countDocuments(filter) { return Promise.resolve(memberships.filter((row) => matches(row, filter)).length); },
    find(filter) { return new Query(() => memberships.filter((row) => matches(row, filter))); },
    async create(docs) {
      const doc = docs[0];
      if (memberships.some((row) => same(row.campaignId, doc.campaignId) && same(row.companyId, doc.companyId))) {
        const error = new Error('duplicate pair'); error.code = 11000; throw error;
      }
      const row = { _id: id(), addedAt: new Date(), ...doc };
      memberships.push(row); return [row];
    },
    async deleteOne(filter) {
      const index = memberships.findIndex((row) => matches(row, filter));
      if (index < 0) return { deletedCount: 0 };
      memberships.splice(index, 1); return { deletedCount: 1 };
    },
  };
  const userModel = { findById(userId) { return new Query(() => users.find((row) => same(row._id, userId)) ?? null); } };
  const authToken = (user) => issueAccessToken(user._id, { secret, expiresInSeconds: 900 });
  const app = createApp({ config, logger: { info() {}, warn() {}, error() {} }, authDependencies: { UserModel: userModel }, campaignDependencies: { CampaignModel: campaignModel, CampaignAccountModel: accountModel, CompanyModel: companyModel, startSession: async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} }) } });
  return { app, users, companies, campaigns, memberships, authToken };
}

async function withHttp(app, callback) {
  const server = createServer(app);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try { return await callback(`http://127.0.0.1:${server.address().port}`); }
  finally { if (server.listening) await new Promise((resolve) => server.close(resolve)); }
}

function req(origin, path, token, { method = 'GET', body } = {}) {
  return fetch(`${origin}/api/v1/campaigns${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test('Campaign schemas enforce required fields, supported status values, strict fields, and date ranges', () => {
  assert.equal(createCampaignSchema.safeParse({ name: 'New', status: 'Draft' }).success, true);
  assert.equal(createCampaignSchema.safeParse({ status: 'Draft' }).success, false);
  assert.equal(createCampaignSchema.safeParse({ name: 'New', status: 'Running' }).success, false);
  assert.equal(createCampaignSchema.safeParse({ name: 'New', status: 'Draft', score: 99 }).success, false);
  assert.equal(createCampaignSchema.safeParse({ name: 'New', status: 'Draft', startDate: '2026-05-02T00:00:00.000Z', endDate: '2026-05-01T00:00:00.000Z' }).success, false);
  assert.equal(updateCampaignSchema.safeParse({ isArchived: true }).success, false);
  assert.deepEqual(listCampaignsQuerySchema.parse({}).page, 1);
  assert.equal(listCampaignsQuerySchema.safeParse({ limit: '101' }).success, false);
});

test('Campaign CRUD uses JWT routes, pagination, role gates, safe DTOs, and soft archive', async () => {
  const context = setup();
  const [admin, salesManager, salesRep, marketing] = context.users;
  await withHttp(context.app, async (origin) => {
    const created = await req(origin, '', context.authToken(marketing), { method: 'POST', body: { name: 'Autumn Launch', status: 'Draft', startDate: '2026-10-01T00:00:00.000Z' } });
    assert.equal(created.status, 201);
    const campaign = (await created.json()).data.campaign;
    assert.equal(campaign.createdBy, undefined);
    assert.equal(campaign.name, 'Autumn Launch');
    assert.equal((await req(origin, '', context.authToken(salesManager))).status, 200);
    assert.equal((await req(origin, '', context.authToken(salesRep))).status, 200);
    assert.equal((await req(origin, '', context.authToken(salesManager), { method: 'POST', body: { name: 'No', status: 'Draft' } })).status, 403);
    assert.equal((await req(origin, `/${campaign.id}`, context.authToken(admin))).status, 200);
    const secondCreate = await req(origin, '', context.authToken(marketing), { method: 'POST', body: { name: 'Winter Launch', status: 'Active' } });
    assert.equal(secondCreate.status, 201);
    const secondPage = await req(origin, '?page=2&limit=1&sortBy=name&sortOrder=asc', context.authToken(admin));
    const secondPageData = (await secondPage.json()).data;
    assert.equal(secondPageData.pagination.page, 2);
    assert.equal(secondPageData.pagination.limit, 1);
    assert.equal(secondPageData.items.length, 1);
    assert.equal((await req(origin, `/${campaign.id}`, context.authToken(marketing), { method: 'PATCH', body: { status: 'Completed' } })).status, 200);
    assert.equal((await req(origin, `/${campaign.id}`, context.authToken(marketing), { method: 'PATCH', body: { status: 'Invalid' } })).status, 400);
    assert.equal((await req(origin, `/${campaign.id}/archive`, context.authToken(admin), { method: 'POST' })).status, 200);
    assert.equal(context.campaigns[0].isArchived, true);
    assert.equal((await req(origin, `/${campaign.id}`, context.authToken(admin))).status, 200);
    assert.equal((await req(origin, '', context.authToken(admin))).status, 200);
    assert.equal((await req(origin, '/not-an-object-id', context.authToken(admin))).status, 400);
  });
});

test('write endpoints are limited to Admin and Marketing Manager for every role', async () => {
  const context = setup();
  const [admin, salesManager, salesRep, marketing] = context.users;
  const existing = { _id: id(), __v: 0, name: 'Secure', status: 'Draft', isArchived: false, createdBy: admin._id, createdAt: new Date(), updatedAt: new Date() };
  context.campaigns.push(existing);
  const targetCompany = String(context.companies[0]._id);
  await withHttp(context.app, async (origin) => {
    for (const [user, expected] of [[admin, 200], [marketing, 200], [salesManager, 403], [salesRep, 403]]) {
      assert.equal((await req(origin, `/${existing._id}`, context.authToken(user), { method: 'PATCH', body: { status: 'Active' } })).status, expected);
    }
    for (const user of [salesManager, salesRep]) {
      assert.equal((await req(origin, `/${existing._id}/companies`, context.authToken(user), { method: 'POST', body: { companyId: targetCompany } })).status, 403);
      assert.equal((await req(origin, `/${existing._id}/archive`, context.authToken(user), { method: 'POST' })).status, 403);
    }
  });
});

test('Company association is transactional, deduplicated, soft-scope aware, and removed by association endpoint', async () => {
  const context = setup();
  const [admin, , salesRep, marketing] = context.users;
  context.campaigns.push({ _id: id(), name: 'Field Event', status: 'Active', isArchived: false, createdBy: admin._id, createdAt: new Date(), updatedAt: new Date() });
  const campaignId = String(context.campaigns[0]._id);
  const activeCompanyId = String(context.companies[0]._id);
  const archivedCompanyId = String(context.companies[2]._id);
  await withHttp(context.app, async (origin) => {
    const add = await req(origin, `/${campaignId}/companies`, context.authToken(marketing), { method: 'POST', body: { companyId: activeCompanyId } });
    assert.equal(add.status, 201);
    const dto = (await add.json()).data.company;
    assert.equal(dto.name, 'Active One');
    assert.equal(dto.assignedTo, undefined);
    assert.equal((await req(origin, `/${campaignId}/companies`, context.authToken(admin), { method: 'POST', body: { companyId: activeCompanyId } })).status, 409);
    assert.equal((await req(origin, `/${campaignId}/companies`, context.authToken(admin), { method: 'POST', body: { companyId: archivedCompanyId } })).status, 404);
    assert.equal((await req(origin, `/${campaignId}/companies`, context.authToken(salesRep))).status, 200);
    const repCampaigns = await req(origin, '', context.authToken(salesRep));
    assert.equal((await repCampaigns.json()).data.items.length, 1);
    assert.equal((await req(origin, `/${campaignId}/companies/not-an-object-id`, context.authToken(admin), { method: 'DELETE' })).status, 400);
    assert.equal((await req(origin, `/${campaignId}/companies/${activeCompanyId}`, context.authToken(admin), { method: 'DELETE' })).status, 200);
    assert.equal(context.memberships.length, 0);
  });
});
