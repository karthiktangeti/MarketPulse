import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { isDatabaseConnected } from './config/database.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createApiRouter } from './routes/apiRoutes.js';
import { logger as defaultLogger } from './utils/logger.js';

export function createApp({ config, databaseStatus = isDatabaseConnected, trackingIndexVerifier, trackingDependencies = {}, logger = defaultLogger, authDependencies = {}, activityDependencies = {}, companyDependencies = {}, contactDependencies = {}, leadDependencies = {}, userDependencies = {}, campaignDependencies = {}, analyticsDependencies = {}, taskDependencies = {}, notificationDependencies = {} }) {
  if (!config) throw new Error('Application config is required');
  const app = express();
  app.disable('x-powered-by');
  if (config.trustedProxyAddresses?.length) {
    const trustedProxyAddresses = new Set(config.trustedProxyAddresses);
    app.set('trust proxy', (address) => trustedProxyAddresses.has(address));
  }
  app.use(helmet());
  const corsOrigins = [
    config.clientUrl,
    ...(config.tracking?.enabled && config.tracking.tokenMode === 'localStorage' ? config.tracking.origins : []),
  ].filter(Boolean);
  const allowedCorsOrigins = new Set(corsOrigins);
  app.use(cors((req, callback) => {
    const origin = req.get('origin');
    const allowedOrigin = origin
      ? (allowedCorsOrigins.has(origin) ? origin : false)
      : (config.clientUrl || false);
    callback(null, {
      origin: allowedOrigin,
      // Workspace cookies are accepted only from the configured client origin.
      // The separate Website Demo origin remains non-credentialed.
      credentials: Boolean(origin && origin === config.clientUrl),
    });
  }));
  app.use(requestLogger(logger));
  app.use(express.json({ limit: config.requestBodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: config.requestBodyLimit }));
  app.use('/api/v1', createApiRouter({ config, isDatabaseConnected: databaseStatus, trackingIndexVerifier, trackingDependencies, authDependencies, activityDependencies, companyDependencies, contactDependencies, leadDependencies, userDependencies, campaignDependencies, analyticsDependencies, taskDependencies, notificationDependencies }));
  app.use(notFoundHandler);
  app.use(createErrorHandler({ nodeEnv: config.nodeEnv, logger }));
  return app;
}
