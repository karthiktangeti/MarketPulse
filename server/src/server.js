import 'dotenv/config';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { loadConfig } from './config/env.js';
import { logger } from './utils/logger.js';
import { createShutdownHandler } from './utils/shutdown.js';
import { createTrackingIndexVerifier } from './services/trackingIndexVerifier.js';
import { createActivityRetentionService } from './services/activityRetentionService.js';
import User from './models/User.js';
import { createNotificationSocket } from './socket/notificationSocket.js';

const config = loadConfig();
const trackingIndexVerifier = createTrackingIndexVerifier({
  enabled: config.tracking.enabled,
  intervalMs: config.tracking.indexVerifyIntervalMs,
  collectionProvider: () => mongoose.connection.db?.collection('activities'),
  logger,
});
const activityRetention = createActivityRetentionService({
  ...config.activityRetention,
  logger,
});
const notificationEmitter = { async emitToUser() {} };
let notificationSocket = null;
const app = createApp({
  config,
  trackingIndexVerifier,
  logger,
  taskDependencies: { notificationEmitter },
  authDependencies: { logoutSession: async (userId) => notificationSocket?.disconnectUser(userId) },
});
const server = createServer(app);
notificationSocket = createNotificationSocket({ httpServer: server, jwtSecret: config.jwtSecret, clientOrigin: config.clientUrl, UserModel: User, logger });
notificationEmitter.emitToUser = notificationSocket.emitToUser;
const shutdown = createShutdownHandler({
  server,
  disconnect: async () => {
    await notificationSocket.close();
    await activityRetention.stop();
    await trackingIndexVerifier.stop();
    await disconnectDatabase(logger);
  },
  logger,
  timeoutMs: config.shutdownTimeoutMs,
});
let shuttingDown = false;

async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutdown_signal_received', { signal });
  try {
    await shutdown();
    process.exitCode = 0;
  } catch (error) {
    logger.error('shutdown_failed', { errorName: error.name });
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => { void handleShutdown('SIGINT'); });
process.once('SIGTERM', () => { void handleShutdown('SIGTERM'); });
server.on('error', (error) => {
  logger.error('http_server_error', { errorName: error.name });
  void handleShutdown('SERVER_ERROR');
});

server.listen(config.port, () => {
  const address = server.address();
  logger.info('http_server_started', {
    port: typeof address === 'object' && address ? address.port : config.port,
    environment: config.nodeEnv,
  });
  if (config.mongodbUri) {
    void (async () => {
      const connected = await connectDatabase(config, logger);
      await trackingIndexVerifier.start();
      if (connected) void activityRetention.start();
    })();
  } else {
    logger.warn('application_started_without_database', { readiness: 'not_ready' });
    void trackingIndexVerifier.start();
  }
});
