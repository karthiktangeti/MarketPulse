import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import test from 'node:test';
import { createTrackingIndexVerifier } from '../src/services/trackingIndexVerifier.js';

const uri = process.env.TEST_MONGODB_URI;
const databaseName = 'marketpulse_phase8_tracking_integration_test';
const prohibitedNames = new Set(['marketpulse', 'marketpulse_dev', 'marketpulse_development', 'marketpulse_prod', 'marketpulse_production', 'development', 'production']);

test('real MongoDB index verifier observes missing, non-unique, and restored eventId indexes in the isolated Phase 8 database', { skip: !uri }, async () => {
  let connection;
  let collection;
  let collectionCreated = false;
  let verifier;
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
    connection = await isolatedMongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false }).asPromise();
    const topology = await connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'MongoDB must be a replica set or sharded cluster');

    const collectionName = `phase8_index_${randomUUID().replaceAll('-', '')}`;
    await connection.db.createCollection(collectionName);
    collectionCreated = true;
    collection = connection.db.collection(collectionName);
    let clock = Date.now();
    verifier = createTrackingIndexVerifier({
      enabled: true,
      isDatabaseConnected: () => connection?.readyState === 1,
      collectionProvider: () => collection,
      intervalMs: 30_000,
      clock: () => clock,
    });

    const missing = await verifier.verify({ force: true });
    assert.equal(missing.state, 'unavailable');
    assert.equal(missing.reason, 'event_id_unique_index_missing');
    let indexes = await collection.listIndexes().toArray();
    assert.equal(indexes.some((index) => index.key?.eventId === 1), false, 'Verifier must not create or repair an index');

    await collection.createIndex({ eventId: 1 }, { name: 'eventId_1' });
    const nonUnique = await verifier.verify({ force: true });
    assert.equal(nonUnique.state, 'unavailable');
    assert.equal(nonUnique.reason, 'event_id_index_not_unique');

    await collection.dropIndex('eventId_1');
    await collection.createIndex({ eventId: 1 }, { name: 'activity_event_id_unique', unique: true });
    clock += 1;
    const restored = await verifier.verify({ force: true });
    assert.equal(restored.state, 'available');
    assert.equal(restored.reason, null);
    assert.ok(restored.lastVerifiedAt);
    indexes = await collection.listIndexes().toArray();
    assert.equal(indexes.some((index) => index.key?.eventId === 1 && index.unique === true), true);
  } finally {
    if (verifier) await verifier.stop();
    if (collectionCreated && collection && connection?.readyState === 1) {
      try { await collection.drop(); } catch { /* Only the uniquely named fixture collection is owned by this test. */ }
    }
    if (connection) await connection.close();
  }
});
