import Activity from '../models/Activity.js';

const RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const DELETE_RETRIES = 2;

function findExpiredIds(ActivityModel, cutoff, batchSize, afterId) {
  const filter = {
    occurredAt: { $lt: cutoff },
    ...(afterId ? { _id: { $gt: afterId } } : {}),
  };
  return ActivityModel.find(filter)
    .select('_id')
    .sort({ _id: 1 })
    .limit(batchSize)
    .lean()
    .exec();
}

function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

export function createActivityRetentionService({
  ActivityModel = Activity,
  intervalMs = 24 * 60 * 60 * 1000,
  batchSize = 500,
  maxBatchesPerRun = 20,
  clock = () => Date.now(),
  pause = wait,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  logger = { info() {}, error() {} },
} = {}) {
  if (!Number.isInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 7 * DAY_MS) {
    throw new Error('Activity retention interval is outside the safe range');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
    throw new Error('Activity retention batch size is outside the safe range');
  }
  if (!Number.isInteger(maxBatchesPerRun) || maxBatchesPerRun < 1 || maxBatchesPerRun > 100) {
    throw new Error('Activity retention run limit is outside the safe range');
  }

  let timer = null;
  let inFlight = null;

  function runOnce() {
    if (inFlight) return inFlight;
    const cutoff = new Date(clock() - RETENTION_DAYS * DAY_MS);
    inFlight = (async () => {
      let deletedCount = 0;
      let batches = 0;
      let batchLimitReached = false;
      let afterId = null;
      try {
        while (batches < maxBatchesPerRun) {
          const expired = await findExpiredIds(ActivityModel, cutoff, batchSize, afterId);
          if (!expired.length) break;
          const ids = expired.map(({ _id }) => _id);
          afterId = ids.at(-1);
          let result;
          for (let attempt = 0; ; attempt += 1) {
            try {
              // Recheck occurredAt at deletion time so a concurrent change cannot remove a newly retained record.
              result = await ActivityModel.deleteMany({ _id: { $in: ids }, occurredAt: { $lt: cutoff } });
              break;
            } catch (error) {
              if (attempt >= DELETE_RETRIES) throw error;
              await pause(100 * (2 ** attempt));
            }
          }
          deletedCount += result.deletedCount ?? 0;
          batches += 1;
          if (expired.length < batchSize) break;
          if (batches === maxBatchesPerRun) batchLimitReached = true;
        }
        const summary = { deletedCount, batches, cutoff: cutoff.toISOString(), batchLimitReached };
        logger.info('activity_retention_cleanup_completed', summary);
        return { success: true, ...summary };
      } catch (error) {
        const summary = { deletedCount, batches, errorName: error?.name || 'Error' };
        logger.error('activity_retention_cleanup_failed', summary);
        return { success: false, ...summary };
      }
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  function start() {
    if (timer) return inFlight ?? Promise.resolve({ success: true, alreadyStarted: true });
    timer = setIntervalFn(() => { void runOnce(); }, intervalMs);
    timer?.unref?.();
    return runOnce();
  }

  async function stop() {
    if (timer) clearIntervalFn(timer);
    timer = null;
    if (inFlight) await inFlight;
  }

  return Object.freeze({ runOnce, start, stop });
}

export { RETENTION_DAYS as ACTIVITY_RETENTION_DAYS };
