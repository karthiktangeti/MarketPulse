import mongoose from 'mongoose';

const MAX_CACHE_MS = 30_000;

function indexIsExactEventId(index) {
  const keys = index?.key;
  return keys && Object.keys(keys).length === 1 && keys.eventId === 1;
}

export function createTrackingIndexVerifier({
  enabled = false,
  isDatabaseConnected = () => mongoose.connection.readyState === 1,
  collectionProvider = () => mongoose.connection.db?.collection('activities'),
  intervalMs = MAX_CACHE_MS,
  clock = () => Date.now(),
  logger = { warn() {}, error() {} },
} = {}) {
  if (!Number.isInteger(intervalMs) || intervalMs < 1000 || intervalMs > MAX_CACHE_MS) {
    throw new Error('Tracking index verification interval must be between 1000 and 30000 ms');
  }

  let lastCheckedAt = null;
  let lastVerifiedAt = null;
  let state = enabled ? 'unavailable' : 'unavailable';
  let reason = enabled ? 'not_verified' : 'tracking_disabled';
  let verificationPromise = null;
  let timer = null;

  function snapshot() {
    if (!enabled) return { state: 'unavailable', reason: 'tracking_disabled', lastVerifiedAt: null };
    if (!isDatabaseConnected()) {
      return { state: 'unavailable', reason: 'database_disconnected', lastVerifiedAt };
    }
    if (state === 'available' && (lastVerifiedAt === null || clock() - lastVerifiedAt > intervalMs)) {
      return { state: 'unavailable', reason: 'verification_stale', lastVerifiedAt };
    }
    return { state, reason, lastVerifiedAt };
  }

  async function verify({ force = false } = {}) {
    if (!enabled) return snapshot();
    if (!isDatabaseConnected()) {
      state = 'unavailable';
      reason = 'database_disconnected';
      lastCheckedAt = clock();
      return snapshot();
    }
    if (verificationPromise) return verificationPromise;
    if (!force && lastCheckedAt !== null && clock() - lastCheckedAt <= intervalMs) return snapshot();

    state = 'unavailable';
    reason = 'verification_in_progress';
    verificationPromise = (async () => {
      try {
        const collection = collectionProvider();
        if (!collection) throw new Error('Activity collection unavailable');
        const indexes = await collection.listIndexes().toArray();
        const eventIndex = indexes.find(indexIsExactEventId);
        lastCheckedAt = clock();
        if (!eventIndex) {
          state = 'unavailable';
          reason = 'event_id_unique_index_missing';
          logger.warn('tracking_index_unavailable', { reason });
          return snapshot();
        }
        if (eventIndex.unique !== true) {
          state = 'unavailable';
          reason = 'event_id_index_not_unique';
          logger.warn('tracking_index_unavailable', { reason });
          return snapshot();
        }
        state = 'available';
        reason = null;
        lastVerifiedAt = clock();
        return snapshot();
      } catch (error) {
        lastCheckedAt = clock();
        state = 'unavailable';
        reason = 'index_catalog_unavailable';
        logger.error('tracking_index_verification_failed', { errorName: error?.name || 'Error' });
        return snapshot();
      } finally {
        verificationPromise = null;
      }
    })();
    return verificationPromise;
  }

  async function start() {
    if (!enabled) return snapshot();
    if (!timer) {
      timer = setInterval(() => { void verify({ force: true }); }, intervalMs);
      timer.unref?.();
    }
    return verify({ force: true });
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (verificationPromise) await verificationPromise;
  }

  async function ensureFresh() {
    const current = snapshot();
    if (current.state === 'available') return current;
    if (isDatabaseConnected() && lastCheckedAt !== null && clock() - lastCheckedAt <= intervalMs) return current;
    return verify({ force: true });
  }

  return Object.freeze({ getStatus: snapshot, verify, start, stop, ensureFresh });
}

export const trackingIndexVerifier = createTrackingIndexVerifier();
