import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createAnalyticsService } from '../src/services/analyticsService.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

function model(name, results = []) {
  const calls = [];
  return {
    calls,
    collection: { name },
    aggregate(pipeline) {
      calls.push(pipeline);
      return { exec: async () => results[calls.length - 1] || [] };
    },
  };
}

function fixtures() {
  return {
    CompanyModel: model('companies', [[{ count: 2 }], [{ _id: 'Low', count: 1 }, { _id: 'High', count: 1 }]]),
    ContactModel: model('contacts', [[{ count: 3 }]]),
    LeadModel: model('leads', [[{ _id: 'New', count: 2 }]]),
    ActivityModel: model('activities', [[], [], []]),
    CampaignModel: model('campaigns', [[{ _id: 'Active', count: 1 }]]),
    CampaignAccountModel: model('campaignaccounts'),
    TaskModel: model('tasks', [[{ _id: 'Pending', count: 4 }]]),
  };
}

test('dashboard calculates totals, distributions and fills activity trend dates', async () => {
  const models = fixtures();
  models.ActivityModel = model('activities', [
    [{ _id: 'pricing_page_visit', count: 2 }],
    [{ _id: '2026-12-09', count: 5 }],
    [{ eventType: 'pricing_page_visit', page: '/pricing', occurredAt: new Date('2026-12-08T10:00:00Z'), companyName: 'Northstar' }],
  ]);
  const service = createAnalyticsService({ ...models, clock: () => Date.parse('2026-12-09T12:00:00Z') });
  const result = await service.dashboard({ userId: new mongoose.Types.ObjectId().toString(), role: ROLES.ADMIN }, { days: 7 });
  assert.equal(result.totals.companies, 2);
  assert.equal(result.totals.contacts, 3);
  assert.equal(result.totals.leads, 2);
  assert.equal(result.totals.campaigns, 1);
  assert.equal(result.leadsByStage.New, 2);
  assert.equal(result.tasksByStatus.Pending, 4);
  assert.equal(result.activityTrends.length, 7);
  assert.equal(result.activityTrends.at(-1).count, 5);
  const dateMatch = models.ActivityModel.calls[0][0].$match.occurredAt;
  assert.equal(dateMatch.$gte.toISOString(), '2026-12-02T12:00:00.000Z');
  assert.equal(dateMatch.$lte.toISOString(), '2026-12-09T12:00:00.000Z');
  assert.deepEqual(result.recentActivity[0], { eventType: 'pricing_page_visit', page: '/pricing', occurredAt: new Date('2026-12-08T10:00:00Z'), companyName: 'Northstar' });
});

test('dashboard endpoint requires a verified access token and validates the period', async (t) => {
  const secret = 'analytics-test-secret-long-enough-for-hmac-sha256';
  const userId = new mongoose.Types.ObjectId();
  const models = fixtures();
  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret }),
    authDependencies: { jwtSecret: secret, UserModel: { findById: async (id) => String(id) === String(userId) ? { _id: userId, isActive: true, role: ROLES.ADMIN } : null } },
    analyticsDependencies: models,
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/analytics/dashboard`;
  const unauthorized = await fetch(base);
  assert.equal(unauthorized.status, 401);
  const token = issueAccessToken(userId, { secret, expiresInSeconds: 300 });
  const invalidPeriod = await fetch(`${base}?days=8`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(invalidPeriod.status, 400);
  const ok = await fetch(`${base}?days=7`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).success, true);
});

test('Sales Representative aggregations enforce active assigned Company scope in MongoDB', async () => {
  const models = fixtures();
  const userId = new mongoose.Types.ObjectId();
  await createAnalyticsService({ ...models, clock: () => Date.parse('2026-12-09T12:00:00Z') })
    .dashboard({ userId: userId.toString(), role: ROLES.SALES_REPRESENTATIVE }, { days: 30 });
  assert.equal(models.CompanyModel.calls[0][0].$match.isArchived, false);
  assert.equal(String(models.CompanyModel.calls[0][0].$match.assignedTo), String(userId));
  for (const [index, pipeline] of models.ActivityModel.calls.entries()) {
    assert.ok(pipeline.some((stage) => stage.$match?.companyId?.$exists === true));
    const companyLookup = pipeline.find((stage) => stage.$lookup?.from === 'companies');
    assert.ok(companyLookup, `Activity query ${index} should scope via Company lookup`);
    assert.equal(companyLookup.$lookup.pipeline[0].$match.isArchived, false);
    assert.equal(String(companyLookup.$lookup.pipeline[0].$match.assignedTo), String(userId));
  }
  assert.ok(models.LeadModel.calls[0][0].$match.assignedTo.equals(userId));
  assert.ok(models.TaskModel.calls[0].some((stage) => stage.$match?.assignedTo?.equals(userId)));
});

test('Marketing Manager receives only Company and campaign metrics and company-associated Activity', async () => {
  const models = fixtures();
  const result = await createAnalyticsService({ ...models, clock: () => Date.parse('2026-12-09T12:00:00Z') })
    .dashboard({ userId: new mongoose.Types.ObjectId().toString(), role: ROLES.MARKETING_MANAGER }, { days: 30 });
  assert.equal('contacts' in result.totals, false);
  assert.equal('leads' in result.totals, false);
  assert.equal('leadsByStage' in result, false);
  assert.equal('tasksByStatus' in result, false);
  for (const pipeline of models.ActivityModel.calls) {
    assert.ok(pipeline[0].$match.companyId.$exists);
    assert.ok(pipeline.some((stage) => stage.$lookup?.from === 'companies'));
  }
  assert.deepEqual(result.companiesByIntent, { Low: 1, Medium: 0, High: 1 });
});

test('empty datasets return zero totals and bounded zero-filled trends', async () => {
  const empty = () => model('empty', []);
  const service = createAnalyticsService({
    CompanyModel: empty(), ContactModel: empty(), LeadModel: empty(), ActivityModel: empty(),
    CampaignModel: empty(), CampaignAccountModel: model('campaignaccounts'), TaskModel: empty(),
    clock: () => Date.parse('2026-12-09T12:00:00Z'),
  });
  const result = await service.dashboard({ userId: new mongoose.Types.ObjectId().toString(), role: ROLES.ADMIN }, { days: 7 });
  assert.equal(result.totals.companies, 0);
  assert.equal(result.totals.contacts, 0);
  assert.equal(result.totals.leads, 0);
  assert.equal(result.activityTrends.length, 7);
  assert.ok(result.activityTrends.every((point) => point.count === 0));
  assert.equal(result.recentActivity.length, 0);
});
