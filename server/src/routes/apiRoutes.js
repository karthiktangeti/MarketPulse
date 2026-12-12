import { Router } from 'express';
import { createAuthRouter, createRoleDemoRouter } from './authRoutes.js';
import { createActivityRouter } from './activityRoutes.js';
import { createCompanyRouter } from './companyRoutes.js';
import { createContactRouter } from './contactRoutes.js';
import { createHealthRouter } from './healthRoutes.js';
import { createLeadRouter } from './leadRoutes.js';
import { createUserRouter } from './userRoutes.js';
import { createTrackingRouter } from './trackingRoutes.js';
import { createCampaignRouter } from './campaignRoutes.js';
import { createAnalyticsRouter } from './analyticsRoutes.js';
import { createTaskRouter } from './taskRoutes.js';
import { createNotificationRouter } from './notificationRoutes.js';

export function createApiRouter({ config, isDatabaseConnected, trackingIndexVerifier, trackingDependencies = {}, authDependencies = {}, activityDependencies = {}, companyDependencies = {}, contactDependencies = {}, leadDependencies = {}, userDependencies = {}, campaignDependencies = {}, analyticsDependencies = {}, taskDependencies = {}, notificationDependencies = {} }) {
  const router = Router();
  const { router: authRouter, authenticate } = createAuthRouter({ config, userManagementDependencies: userDependencies, ...authDependencies });
  router.use('/health', createHealthRouter({
    isDatabaseConnected,
    getTrackingIndexStatus: () => trackingIndexVerifier?.getStatus?.() ?? {
      state: 'unavailable', reason: config.tracking?.enabled ? 'not_verified' : 'tracking_disabled', lastVerifiedAt: null,
    },
  }));
  router.use('/auth', authRouter);
  router.use('/activities', createActivityRouter({ authenticate, ...activityDependencies }));
  router.use('/companies', createCompanyRouter({ authenticate, ...companyDependencies }));
  router.use('/contacts', createContactRouter({ authenticate, ...contactDependencies }));
  router.use('/leads', createLeadRouter({ authenticate, ...leadDependencies }));
  router.use('/campaigns', createCampaignRouter({ authenticate, ...campaignDependencies }));
  router.use('/analytics', createAnalyticsRouter({ authenticate, ...analyticsDependencies }));
  router.use('/tasks', createTaskRouter({ authenticate, ...taskDependencies }));
  router.use('/notifications', createNotificationRouter({ authenticate, ...notificationDependencies }));
  router.use('/users', createUserRouter({ ...userDependencies, authenticate, config, logoutSession: authDependencies.logoutSession }));
  if (config.tracking?.enabled) router.use('/tracking', createTrackingRouter({
    config,
    ...trackingDependencies,
    trackingIndexVerifier,
    authenticate,
  }));
  if (config.nodeEnv !== 'production') {
    router.use('/_test/auth', createRoleDemoRouter({ authenticate }));
  }
  return router;
}
