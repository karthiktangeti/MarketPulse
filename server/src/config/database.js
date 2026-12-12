import mongoose from 'mongoose';
import { logger as defaultLogger } from '../utils/logger.js';

let connectionPromise = null;
let listenersAttached = false;

function attachConnectionListeners(logger) {
  if (listenersAttached) return;
  mongoose.connection.on('disconnected', () => logger.warn('database_disconnected'));
  mongoose.connection.on('error', (error) => logger.error('database_connection_error', { errorName: error.name }));
  listenersAttached = true;
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

export function connectDatabase(config, logger = defaultLogger) {
  if (!config.mongodbUri) {
    logger.warn('database_connection_skipped', { reason: 'MONGODB_URI_not_configured' });
    return Promise.resolve(false);
  }
  if (isDatabaseConnected()) return Promise.resolve(true);
  if (connectionPromise) return connectionPromise;

  attachConnectionListeners(logger);
  connectionPromise = mongoose.connect(config.mongodbUri, {
    autoIndex: config.autoIndex,
    serverSelectionTimeoutMS: config.dbConnectTimeoutMs,
  }).then(() => {
    logger.info('database_connected');
    return true;
  }).catch((error) => {
    logger.error('database_connection_failed', { errorName: error.name });
    return false;
  }).finally(() => {
    connectionPromise = null;
  });
  return connectionPromise;
}

export async function disconnectDatabase(logger = defaultLogger) {
  if (connectionPromise) await connectionPromise;
  if (mongoose.connection.readyState === 0) return;
  await mongoose.disconnect();
  logger.info('database_disconnected');
}
