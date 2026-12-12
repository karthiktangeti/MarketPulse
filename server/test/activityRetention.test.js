import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivityRetentionService, ACTIVITY_RETENTION_DAYS } from '../src/services/activityRetentionService.js';
import { loadConfig } from '../src/config/env.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('retention schedule configuration has conservative defaults and bounded overrides', () => {
  const base = { NODE_ENV: 'test', JWT_SECRET: 'activity-retention-test-secret-long-enough' };
  assert.deepEqual(loadConfig(base).activityRetention, {
    intervalMs: 24 * 60 * 60 * 1000,
    batchSize: 500,
    maxBatchesPerRun: 20,
  });
  assert.deepEqual(loadConfig({
    ...base,
    ACTIVITY_RETENTION_INTERVAL_MS: '3600000',
    ACTIVITY_RETENTION_BATCH_SIZE: '50',
    ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN: '4',
  }).activityRetention, { intervalMs: 3_600_000, batchSize: 50, maxBatchesPerRun: 4 });
  assert.throws(() => loadConfig({ ...base, ACTIVITY_RETENTION_INTERVAL_MS: '500' }), /ACTIVITY_RETENTION_INTERVAL_MS/);
  assert.throws(() => loadConfig({ ...base, ACTIVITY_RETENTION_BATCH_SIZE: '1001' }), /ACTIVITY_RETENTION_BATCH_SIZE/);
  assert.throws(() => loadConfig({ ...base, ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN: '0' }), /ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN/);
});

function makeModel(rows, { findFailure, deleteFailureCount = 0, onFind } = {}) {
  const operations = { finds: [], deletes: [] };
  let remainingFailures = deleteFailureCount;
  return {
    operations,
    find(filter) {
      operations.finds.push(filter);
      onFind?.();
      return {
        select(projection) { operations.projection = projection; return this; },
        sort(sort) { operations.sort = sort; return this; },
        limit(limit) { operations.limit = limit; return this; },
        lean() { return this; },
        async exec() {
          if (findFailure) throw findFailure;
          return rows.filter((row) => row.occurredAt < filter.occurredAt.$lt
            && (!filter._id || String(row._id) > String(filter._id.$gt)))
            .sort((a, b) => String(a._id).localeCompare(String(b._id)))
            .slice(0, operations.limit);
        },
      };
    },
    async deleteMany(filter) {
      operations.deletes.push(filter);
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error('injected database failure');
      }
      const ids = new Set(filter._id.$in.map(String));
      const before = rows.length;
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (ids.has(String(rows[index]._id)) && rows[index].occurredAt < filter.occurredAt.$lt) rows.splice(index, 1);
      }
      return { deletedCount: before - rows.length };
    },
  };
}

function record(id, occurredAt, createdAt) { return { _id: id, occurredAt: new Date(occurredAt), createdAt: new Date(createdAt) }; }

test('retention uses the 90-day occurredAt cutoff and preserves exact-boundary and recent events regardless of createdAt', async () => {
  const now = Date.parse('2026-12-09T12:00:00.000Z');
  const cutoff = now - ACTIVITY_RETENTION_DAYS * DAY_MS;
  const rows = [
    record('old-event-secret', cutoff - 1, now),
    record('exact-boundary', cutoff, now - 120 * DAY_MS),
    record('recent-event', now - DAY_MS, now - 120 * DAY_MS),
  ];
  const model = makeModel(rows);
  const service = createActivityRetentionService({ ActivityModel: model, clock: () => now, batchSize: 10, maxBatchesPerRun: 2 });

  const result = await service.runOnce();

  assert.equal(result.success, true);
  assert.equal(result.deletedCount, 1);
  assert.deepEqual(rows.map(({ _id }) => _id), ['exact-boundary', 'recent-event']);
  assert.deepEqual(model.operations.finds[0], { occurredAt: { $lt: new Date(cutoff) } });
  assert.deepEqual(model.operations.sort, { _id: 1 });
  assert.equal(model.operations.projection, '_id');
});

test('retention deletes deterministic bounded batches and resumes safely on a later run', async () => {
  const now = Date.parse('2026-12-09T12:00:00.000Z');
  const rows = Array.from({ length: 5 }, (_, index) => record(`old-${index}`, now - (100 + index) * DAY_MS, now));
  const model = makeModel(rows);
  const service = createActivityRetentionService({ ActivityModel: model, clock: () => now, batchSize: 2, maxBatchesPerRun: 2 });

  const first = await service.runOnce();
  assert.deepEqual({ deletedCount: first.deletedCount, batches: first.batches, limited: first.batchLimitReached }, { deletedCount: 4, batches: 2, limited: true });
  assert.equal(model.operations.deletes[0]._id.$in.length, 2);
  assert.deepEqual(model.operations.deletes[0]._id.$in, ['old-0', 'old-1']);
  assert.deepEqual(model.operations.finds[1]._id, { $gt: 'old-1' });

  const second = await service.runOnce();
  assert.equal(second.deletedCount, 1);
  assert.equal(rows.length, 0);
});

test('retention retries failed idempotent batches and avoids logging identifiers or event payloads', async () => {
  const now = Date.now();
  const rows = [record('event-id-sensitive', now - 100 * DAY_MS, now)];
  const model = makeModel(rows, { deleteFailureCount: 2 });
  const waits = [];
  const logs = [];
  const service = createActivityRetentionService({
    ActivityModel: model,
    clock: () => now,
    batchSize: 2,
    maxBatchesPerRun: 1,
    pause: async (ms) => waits.push(ms),
    logger: { info: (name, fields) => logs.push([name, fields]), error: (name, fields) => logs.push([name, fields]) },
  });

  const result = await service.runOnce();

  assert.equal(result.success, true);
  assert.equal(result.deletedCount, 1);
  assert.deepEqual(waits, [100, 200]);
  assert.equal(model.operations.deletes.length, 3);
  assert.equal(JSON.stringify(logs).includes('event-id-sensitive'), false);
  assert.deepEqual(Object.keys(logs[0][1]).sort(), ['batchLimitReached', 'batches', 'cutoff', 'deletedCount']);
});

test('overlapping invocations share one cleanup run and a database failure is contained', async () => {
  let release;
  let finds = 0;
  const blocker = new Promise((resolve) => { release = resolve; });
  const rows = [record('unrelated-sensitive-id', Date.now() - 100 * DAY_MS, Date.now())];
  const model = makeModel(rows, { onFind: () => { finds += 1; } });
  const originalFind = model.find.bind(model);
  model.find = (filter) => {
    const query = originalFind(filter);
    const originalExec = query.exec;
    query.exec = async () => { await blocker; return originalExec(); };
    return query;
  };
  const service = createActivityRetentionService({ ActivityModel: model, intervalMs: 60_000, batchSize: 1, maxBatchesPerRun: 1 });
  const first = service.runOnce();
  const second = service.runOnce();
  assert.equal(first, second);
  release();
  await first;
  assert.equal(finds, 1); // Both invocations share the single bounded batch query.

  const logs = [];
  const failure = createActivityRetentionService({
    ActivityModel: makeModel([], { findFailure: new Error('database unavailable') }),
    logger: { info() {}, error: (name, fields) => logs.push([name, fields]) },
  });
  const failed = await failure.runOnce();
  assert.equal(failed.success, false);
  assert.equal(logs.length, 1);
  assert.equal(JSON.stringify(logs).includes('unrelated-sensitive-id'), false);
});

test('retention schedule starts once and shutdown clears its timer and waits for active work', async () => {
  let scheduled;
  let clearCount = 0;
  const model = makeModel([]);
  const service = createActivityRetentionService({
    ActivityModel: model,
    intervalMs: 60_000,
    setIntervalFn: (callback, interval) => { scheduled = { callback, interval, unref() {} }; return scheduled; },
    clearIntervalFn: (timer) => { assert.equal(timer, scheduled); clearCount += 1; },
  });
  await service.start();
  await service.start();
  assert.equal(scheduled.interval, 60_000);
  await service.stop();
  assert.equal(clearCount, 1);
});
