import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import Activity from '../src/models/Activity.js';
import Company from '../src/models/Company.js';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { createTrackingIndexVerifier } from '../src/services/trackingIndexVerifier.js';
import { createActivityRetentionService } from '../src/services/activityRetentionService.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { ROLES } from '../src/utils/roles.js';

const uri = process.env.TEST_MONGODB_URI;
const databaseName = 'marketpulse_phase8_tracking_integration_test';
const prohibitedNames = new Set([
  'marketpulse', 'marketpulse_dev', 'marketpulse_development',
  'marketpulse_prod', 'marketpulse_production', 'development', 'production',
]);
const siteId = 'phase8-mongo-test';
const siteKey = 'phase8-mongo-public-site-key-123';
const secret = 'phase8-mongo-tracking-secret-with-at-least-32-characters';
const jwtSecret = 'phase8-mongo-jwt-secret-with-at-least-32-characters';
const formId = 'mongo-test-form';
const origin = 'https://phase8-mongo.test';
const silentLogger = { info() {}, warn() {}, error() {} };

async function withServer(app, callback) {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

test('real MongoDB enforces event index gate, concurrent idempotency, partial retry, and Company mapping/archive behavior', { skip: !uri }, async () => {
  let connection;
  let activityCollection;
  let companyCollection;
  let activityCollectionCreated = false;
  let companyCollectionCreated = false;
  let verifier;
  const createdEventIds = new Set();
  const createdCompanyIds = new Set();
  const users = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE, ROLES.SALES_REPRESENTATIVE, ROLES.MARKETING_MANAGER].map((role) => ({
    _id: new mongoose.Types.ObjectId(), role, isActive: true,
  }));
  const [admin, salesManager, salesRep, otherRep, marketingManager] = users;
  try {
    let parsed;
    try {
      parsed = new URL(uri);
    } catch {
      throw new Error('TEST_MONGODB_URI is invalid; connection details are not displayed');
    }
    const configuredName = parsed.pathname.replace(/^\//, '').split('/')[0];
    assert.ok(!prohibitedNames.has(configuredName.toLowerCase()), 'Refusing a development or production database');
    assert.equal(configuredName, databaseName, 'TEST_MONGODB_URI must target the exact dedicated Phase 8 integration database');

    const isolatedMongoose = new mongoose.Mongoose();
    connection = await isolatedMongoose.createConnection(uri, {
      serverSelectionTimeoutMS: 5000,
      autoIndex: false,
    }).asPromise();
    const topology = await connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MongoDB must be a replica set or sharded cluster');

    const runId = randomUUID().replaceAll('-', '');
    const activityCollectionName = `phase8_events_${runId}`;
    const companyCollectionName = `phase8_companies_${runId}`;
    await connection.db.createCollection(activityCollectionName);
    activityCollectionCreated = true;
    await connection.db.createCollection(companyCollectionName);
    companyCollectionCreated = true;
    activityCollection = connection.db.collection(activityCollectionName);
    companyCollection = connection.db.collection(companyCollectionName);

    const activitySchema = Activity.schema.clone();
    activitySchema.set('collection', activityCollectionName);
    const companySchema = Company.schema.clone();
    companySchema.set('collection', companyCollectionName);
    const ActivityModel = connection.model(`Activity_${runId}`, activitySchema, activityCollectionName);
    const CompanyModel = connection.model(`Company_${runId}`, companySchema, companyCollectionName);

    const company = await CompanyModel.create({
      name: `Phase 8 fixture ${runId}`,
      createdBy: new isolatedMongoose.Types.ObjectId(),
      assignedTo: salesRep._id,
      isArchived: false,
    });
    createdCompanyIds.add(company._id);
    const otherCompany = await CompanyModel.create({
      name: `Phase 8 other fixture ${runId}`,
      createdBy: new isolatedMongoose.Types.ObjectId(),
      assignedTo: otherRep._id,
      isArchived: false,
    });
    createdCompanyIds.add(otherCompany._id);

    let clock = Date.now();
    verifier = createTrackingIndexVerifier({
      enabled: true,
      intervalMs: 30_000,
      clock: () => clock,
      isDatabaseConnected: () => connection?.readyState === 1,
      collectionProvider: () => activityCollection,
    });

    const config = loadConfig({
      NODE_ENV: 'test',
      CLIENT_URL: 'http://localhost:5173',
      JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
      TRACKING_ENABLED: 'true',
      TRACKING_TOKEN_MODE: 'cookie',
      TRACKING_SITE_ID: siteId,
      TRACKING_SITE_KEY: siteKey,
      TRACKING_COMPANY_ID: company._id.toString(),
      TRACKING_FORM_ID: formId,
      TRACKING_SECRET: secret,
      TRACKING_ORIGINS: origin,
    });
    const app = createApp({
      config,
      logger: silentLogger,
      authDependencies: {
        UserModel: { findById: async (id) => users.find((user) => String(user._id) === String(id)) ?? null },
      },
      activityDependencies: { ActivityModel, CompanyModel },
      trackingIndexVerifier: verifier,
      trackingDependencies: { ActivityModel, CompanyModel, startSession: () => connection.startSession(), clock: () => clock },
    });
    const localConfig = loadConfig({
      NODE_ENV: 'test',
      CLIENT_URL: 'http://localhost:5173',
      JWT_SECRET: jwtSecret,
      TRACKING_ENABLED: 'true',
      TRACKING_TOKEN_MODE: 'localStorage',
      TRACKING_SITE_ID: siteId,
      TRACKING_SITE_KEY: siteKey,
      TRACKING_COMPANY_ID: company._id.toString(),
      TRACKING_FORM_ID: formId,
      TRACKING_SECRET: secret,
      TRACKING_ORIGINS: origin,
    });
    const localApp = createApp({
      config: localConfig,
      logger: silentLogger,
      authDependencies: {
        UserModel: { findById: async (id) => users.find((user) => String(user._id) === String(id)) ?? null },
      },
      activityDependencies: { ActivityModel, CompanyModel },
      trackingIndexVerifier: verifier,
      trackingDependencies: { ActivityModel, CompanyModel, startSession: () => connection.startSession(), clock: () => clock },
    });

    const missingIndex = await verifier.verify({ force: true });
    assert.equal(missingIndex.reason, 'event_id_unique_index_missing');

    await withServer(app, async (baseUrl) => {
      const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteKey }),
      });
      const bootstrapData = (await bootstrap.json()).data;
      const cookie = bootstrap.headers.get('set-cookie').match(/__Host-mp_tracking=([^;]*)/)[1];
      const submit = (events) => fetch(`${baseUrl}/api/v1/tracking/events`, {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: `__Host-mp_tracking=${cookie}`,
          'X-Tracking-CSRF': bootstrapData.csrfToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ events }),
      });

      const gatedEvent = randomUUID();
      createdEventIds.add(gatedEvent);
      const gated = await submit([{ eventId: gatedEvent, eventType: 'homepage_visit', page: '/' }]);
      assert.equal(gated.status, 503);
      assert.equal((await activityCollection.countDocuments({ eventId: gatedEvent })), 0);

      await activityCollection.createIndex({ eventId: 1 }, { name: 'activity_event_id_unique', unique: true });
      clock += 1;
      assert.equal((await verifier.verify({ force: true })).state, 'available');

      const concurrentId = randomUUID();
      createdEventIds.add(concurrentId);
      const concurrentEvent = { eventId: concurrentId, eventType: 'homepage_visit', page: '/' };
      const concurrentResponses = await Promise.all([submit([concurrentEvent]), submit([concurrentEvent])]);
      assert.deepEqual(await Promise.all(concurrentResponses.map(async (response) => {
        assert.equal(response.status, 200);
        return (await response.json()).data.results[0].status;
      })).then((statuses) => statuses.sort()), ['accepted', 'duplicate']);
      assert.equal(await activityCollection.countDocuments({ eventId: concurrentId }), 1);
      assert.equal((await CompanyModel.findById(company._id).lean()).intentScore, 5);

      const partialId = randomUUID();
      const conflictId = randomUUID();
      createdEventIds.add(partialId);
      createdEventIds.add(conflictId);
      await submit([{ eventId: conflictId, eventType: 'homepage_visit', page: '/original' }]);
      const partial = await submit([
        { eventId: partialId, eventType: 'product_page_visit', page: '/product' },
        { eventId: conflictId, eventType: 'homepage_visit', page: '/changed' },
      ]);
      assert.deepEqual((await partial.json()).data.results.map(({ status }) => status), ['accepted', 'conflict']);
      const retry = await submit([
        { eventId: partialId, eventType: 'product_page_visit', page: '/product' },
        { eventId: conflictId, eventType: 'homepage_visit', page: '/changed' },
      ]);
      assert.deepEqual((await retry.json()).data.results.map(({ status }) => status), ['duplicate', 'conflict']);
      assert.equal((await ActivityModel.findOne({ eventId: conflictId }).lean()).page, '/original');
      assert.equal((await CompanyModel.findById(company._id).lean()).intentScore, 15);

      const activeCompanyEvent = randomUUID();
      createdEventIds.add(activeCompanyEvent);
      const active = await submit([{ eventId: activeCompanyEvent, eventType: 'homepage_visit', page: '/' }]);
      assert.equal((await active.json()).data.results[0].status, 'accepted');
      const activeRecord = await ActivityModel.findOne({ eventId: activeCompanyEvent }).lean();
      assert.equal(activeRecord.companyId.toString(), company._id.toString());
      assert.equal(activeRecord.metadata._system.identification.confidence, 'simulated');

      await CompanyModel.updateOne({ _id: company._id }, { $set: { isArchived: true } });
      const archivedEvent = randomUUID();
      createdEventIds.add(archivedEvent);
      const archived = await submit([{ eventId: archivedEvent, eventType: 'homepage_visit', page: '/' }]);
      assert.equal((await archived.json()).data.results[0].status, 'accepted');
      const archivedRecord = await ActivityModel.findOne({ eventId: archivedEvent }).lean();
      assert.equal(Object.hasOwn(archivedRecord, 'companyId'), false);
      assert.equal(archivedRecord.metadata._system.associationStatus, 'unassociated_archived_company');

      const archivedHistoryId = randomUUID();
      createdEventIds.add(archivedHistoryId);
      await ActivityModel.create({
        eventId: archivedHistoryId,
        companyId: company._id,
        visitorId: 'server-authored-integration-visitor',
        sessionId: 'server-authored-integration-session',
        eventType: 'product_page_visit',
        page: '/historical',
        occurredAt: new Date(clock - 60_000),
      });
      const otherCompanyEventId = randomUUID();
      createdEventIds.add(otherCompanyEventId);
      await ActivityModel.create({
        eventId: otherCompanyEventId,
        companyId: otherCompany._id,
        visitorId: 'server-authored-other-visitor',
        sessionId: 'server-authored-other-session',
        eventType: 'pricing_page_visit',
        page: '/pricing',
        occurredAt: new Date(clock - 30_000),
      });

      const issueToken = (user) => issueAccessToken(user._id, { secret: jwtSecret, expiresInSeconds: 900 });
      const readActivities = (user, query = '') => fetch(`${baseUrl}/api/v1/activities${query}`, {
        headers: { Authorization: `Bearer ${issueToken(user)}` },
      });
      for (const roleUser of [admin, salesManager]) {
        const response = await readActivities(roleUser);
        assert.equal(response.status, 200);
        const items = (await response.json()).data.items;
        assert.ok(items.some(({ id }) => id === String(archivedHistoryId)));
        assert.ok(items.some(({ companyId: itemCompanyId }) => itemCompanyId === null));
      }
      const repResponse = await readActivities(salesRep);
      assert.equal(repResponse.status, 200);
      const repItems = (await repResponse.json()).data.items;
      assert.ok(repItems.some(({ id }) => id === String(activeCompanyEvent)));
      assert.ok(!repItems.some(({ id }) => id === String(archivedHistoryId)));
      assert.ok(!repItems.some(({ companyId: itemCompanyId }) => itemCompanyId === null));
      const outOfScope = await readActivities(salesRep, `?companyId=${otherCompany._id}`);
      assert.deepEqual((await outOfScope.json()).data.items, []);
      const marketingResponse = await readActivities(marketingManager);
      assert.equal(marketingResponse.status, 200);
      const marketingItems = (await marketingResponse.json()).data.items;
      assert.ok(marketingItems.some(({ id }) => id === String(otherCompanyEventId)));
      assert.ok(!marketingItems.some(({ id }) => id === String(archivedHistoryId)));
      assert.ok(!marketingItems.some(({ companyId: itemCompanyId }) => itemCompanyId === null));
      assert.deepEqual(Object.keys(marketingItems[0]).sort(), ['companyId', 'eventType', 'id', 'occurredAt', 'page']);

      const retentionNow = clock;
      const retentionCutoff = retentionNow - (90 * 24 * 60 * 60 * 1000);
      const expiredEventId = randomUUID();
      const freshOccurredEventId = randomUUID();
      createdEventIds.add(expiredEventId);
      createdEventIds.add(freshOccurredEventId);
      await ActivityModel.create({ eventId: expiredEventId, visitorId: 'retention-fixture', eventType: 'homepage_visit', page: '/', occurredAt: new Date(retentionCutoff - 1) });
      await ActivityModel.create({ eventId: freshOccurredEventId, visitorId: 'retention-fixture', eventType: 'homepage_visit', page: '/', occurredAt: new Date(retentionNow) });
      await activityCollection.updateOne({ eventId: freshOccurredEventId }, { $set: { createdAt: new Date(retentionNow - (120 * 24 * 60 * 60 * 1000)) } });
      const retention = createActivityRetentionService({ ActivityModel, clock: () => retentionNow, batchSize: 2, maxBatchesPerRun: 20, logger: silentLogger });
      const retentionResult = await retention.runOnce();
      assert.equal(retentionResult.success, true);
      assert.equal(await activityCollection.countDocuments({ eventId: expiredEventId }), 0);
      assert.equal(await activityCollection.countDocuments({ eventId: freshOccurredEventId }), 1);

      const withdrawal = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'DELETE',
        headers: {
          Origin: origin,
          Cookie: `__Host-mp_tracking=${cookie}`,
          'X-Tracking-CSRF': bootstrapData.csrfToken,
        },
      });
      assert.equal(withdrawal.status, 200);
      assert.match(withdrawal.headers.get('set-cookie'), /Max-Age=0/);
    });

    await withServer(localApp, async (baseUrl) => {
      const bootstrap = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteKey }),
      });
      assert.equal(bootstrap.status, 201);
      assert.equal(bootstrap.headers.has('set-cookie'), false);
      const session = (await bootstrap.json()).data;
      const localEventId = randomUUID();
      createdEventIds.add(localEventId);
      const eventResponse = await fetch(`${baseUrl}/api/v1/tracking/events`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Tracking-CSRF': session.csrfToken },
        body: JSON.stringify({ visitorToken: session.visitorToken, events: [{ eventId: localEventId, eventType: 'homepage_visit', page: '/' }] }),
      });
      assert.equal((await eventResponse.json()).data.results[0].status, 'accepted');
      const withdrawal = await fetch(`${baseUrl}/api/v1/tracking/session`, {
        method: 'DELETE',
        headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Tracking-CSRF': session.csrfToken },
        body: JSON.stringify({ visitorToken: session.visitorToken }),
      });
      assert.equal(withdrawal.status, 200);
    });
  } finally {
    if (verifier) await verifier.stop();
    if (activityCollection && createdEventIds.size && connection?.readyState === 1) {
      try { await activityCollection.deleteMany({ eventId: { $in: [...createdEventIds] } }); } catch { /* Only this run's event IDs are removed. */ }
    }
    if (companyCollection && createdCompanyIds.size && connection?.readyState === 1) {
      try { await companyCollection.deleteMany({ _id: { $in: [...createdCompanyIds] } }); } catch { /* Only this run's Company IDs are removed. */ }
    }
    if (activityCollectionCreated && connection?.readyState === 1) {
      try { await activityCollection.drop(); } catch { /* This uniquely named collection belongs to this test run. */ }
    }
    if (companyCollectionCreated && connection?.readyState === 1) {
      try { await companyCollection.drop(); } catch { /* This uniquely named collection belongs to this test run. */ }
    }
    if (connection) await connection.close();
  }
});
