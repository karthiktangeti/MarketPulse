import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import Contact from '../models/Contact.js';
import { AppError } from '../utils/appError.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createTrackingService } from '../services/trackingService.js';
import { createTrackingDemoService } from '../services/trackingDemoService.js';
import { ROLES } from '../utils/roles.js';
import { createTrackingEventRequestSchema } from '../validation/trackingEventSchemas.js';
import {
  createTrackingIdentity,
  isSessionExpired,
  issueCsrfToken,
  issueRenewalCsrfToken,
  issueVisitorToken,
  safeCompare,
  trackingIdentityFromClaims,
  TrackingTokenError,
  verifyCsrfToken,
  verifyRenewalCsrfToken,
  verifyVisitorToken,
  SESSION_LIFETIME_MS,
} from '../utils/trackingTokens.js';
import {
  cookieSessionBodySchema,
  cookieWithdrawalBodySchema,
  demoSessionBodySchema,
  localStorageSessionBodySchema,
  localStorageWithdrawalBodySchema,
} from '../validation/trackingSchemas.js';

export const TRACKING_COOKIE_NAME = '__Host-mp_tracking';
const COOKIE_OPTIONS = Object.freeze({
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/',
});

function invalidToken() {
  return new AppError(401, 'TRACKING_TOKEN_INVALID', 'Tracking token is invalid');
}

function invalidCsrf() {
  return new AppError(403, 'TRACKING_CSRF_INVALID', 'Tracking request could not be verified');
}

function validateBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError(400, 'INVALID_INPUT', 'Request validation failed');
  return result.data;
}

function readCookie(req, cookieName) {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== cookieName) continue;
    try {
      return decodeURIComponent(pair.slice(separator + 1).trim());
    } catch {
      return '';
    }
  }
  return null;
}

function setNoStore(res) {
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
}

function sessionRateLimiter(trackingConfig, rateLimitOptions) {
  return rateLimit({
    windowMs: trackingConfig.sessionRateLimitWindowMs,
    limit: trackingConfig.sessionRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitOptions,
    handler: (req, res) => {
      const resetTime = req.rateLimit?.resetTime?.getTime();
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime - Date.now()) / 1000))
        : Math.ceil(trackingConfig.sessionRateLimitWindowMs / 1000);
      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: { code: 'TRACKING_RATE_LIMITED', message: 'Tracking request limit exceeded' },
      });
    },
  });
}

function eventRateLimiter(trackingConfig, rateLimitOptions) {
  return rateLimit({
    windowMs: trackingConfig.eventRateLimitWindowMs,
    limit: trackingConfig.eventRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitOptions,
    handler: (req, res) => {
      const resetTime = req.rateLimit?.resetTime?.getTime();
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime - Date.now()) / 1000))
        : Math.ceil(trackingConfig.eventRateLimitWindowMs / 1000);
      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: { code: 'TRACKING_RATE_LIMITED', message: 'Tracking request limit exceeded' },
      });
    },
  });
}

function createSiteEventBudget({ limit, windowMs, clock }) {
  let windowStartedAt = Math.floor(clock() / windowMs) * windowMs;
  let eventCount = 0;
  return Object.freeze({
    consume(count) {
      const now = clock();
      if (now >= windowStartedAt + windowMs) {
        windowStartedAt = Math.floor(now / windowMs) * windowMs;
        eventCount = 0;
      }
      if (count > limit - eventCount) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowStartedAt + windowMs - now) / 1000)) };
      }
      eventCount += count;
      return { allowed: true };
    },
  });
}

export function createTrackingRouter({
  config,
  trackingIndexVerifier,
  ActivityModel,
  CompanyModel,
  startSession,
  logger,
  clock = () => Date.now(),
  sessionRateLimitOptions = {},
  eventRateLimitOptions = {},
  siteBudgetOptions = {},
  authenticate,
  ContactModel = Contact,
  trackingDemoService = createTrackingDemoService({ ContactModel, CompanyModel }),
} = {}) {
  const tracking = config?.tracking;
  if (!tracking?.enabled) throw new Error('Tracking routes require enabled tracking configuration');
  const router = Router();
  const limiter = sessionRateLimiter(tracking, sessionRateLimitOptions);
  const eventsLimiter = eventRateLimiter(tracking, eventRateLimitOptions);
  const siteBudget = createSiteEventBudget({
    limit: tracking.siteEventLimitMax,
    windowMs: tracking.siteEventLimitWindowMs,
    clock,
    ...siteBudgetOptions,
  });
  const trackingService = createTrackingService({
    config,
    trackingIndexVerifier,
    ActivityModel,
    CompanyModel,
    startSession,
    clock,
    logger,
  });

  const enforceOrigin = (req, _res, next) => {
    if (typeof req.get('origin') !== 'string' || !tracking.origins.includes(req.get('origin'))) {
      return next(new AppError(403, 'TRACKING_ORIGIN_INVALID', 'Tracking origin is not allowed'));
    }
    return next();
  };

  function proofFromRequest(req, body) {
    return tracking.tokenMode === 'cookie'
      ? readCookie(req, TRACKING_COOKIE_NAME)
      : body.visitorToken ?? null;
  }

  function verifyProof(token) {
    if (typeof token !== 'string' || token.length === 0) throw invalidToken();
    try {
      return verifyVisitorToken(token, {
        secret: tracking.secret,
        siteId: tracking.siteId,
        now: clock(),
      });
    } catch (error) {
      if (error instanceof TrackingTokenError) throw invalidToken();
      throw error;
    }
  }

  router.post('/demo-session', enforceOrigin, authenticate, authorizeRoles(ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE), limiter, async (req, res, next) => {
    try {
      const body = validateBody(demoSessionBodySchema, req.body ?? {});
      if (!safeCompare(body.siteKey, tracking.siteKey)) {
        throw new AppError(404, 'TRACKING_SITE_NOT_FOUND', 'Tracking site not found');
      }
      const { companyId } = await trackingDemoService.resolveContactCompany(req.auth, body.contactId);
      const identity = createTrackingIdentity({ siteId: tracking.siteId, companyId, now: clock() });
      const visitorToken = issueVisitorToken(identity, tracking.secret, clock());
      const csrfToken = issueCsrfToken(identity, tracking.secret, clock());
      const renewalCsrfToken = tracking.tokenMode === 'cookie'
        ? issueRenewalCsrfToken(identity, tracking.secret, clock())
        : null;
      setNoStore(res);
      if (tracking.tokenMode === 'cookie') {
        res.cookie(TRACKING_COOKIE_NAME, visitorToken, { ...COOKIE_OPTIONS, maxAge: identity.visitorExpiresAt - clock() });
      }
      const data = {
        csrfToken,
        sessionExpiresAt: new Date(identity.sessionExpiresAt).toISOString(),
        visitorExpiresAt: new Date(identity.visitorExpiresAt).toISOString(),
      };
      if (tracking.tokenMode === 'cookie') data.renewalCsrfToken = renewalCsrfToken;
      else data.visitorToken = visitorToken;
      return res.status(201).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/session', enforceOrigin, limiter, (req, res, next) => {
    try {
      const schema = tracking.tokenMode === 'cookie' ? cookieSessionBodySchema : localStorageSessionBodySchema;
      const body = validateBody(schema, req.body ?? {});
      if (!safeCompare(body.siteKey, tracking.siteKey)) {
        throw new AppError(404, 'TRACKING_SITE_NOT_FOUND', 'Tracking site not found');
      }

      const existingToken = proofFromRequest(req, body);
      let identity;
      let claims;
      if (existingToken !== null) {
        claims = verifyProof(existingToken);
        if (tracking.tokenMode === 'cookie') {
          const renewalCsrfHeader = req.get('x-tracking-csrf');
          if (typeof renewalCsrfHeader !== 'string' || !renewalCsrfHeader) throw invalidCsrf();
          try {
            verifyRenewalCsrfToken(renewalCsrfHeader, claims, tracking.secret, clock());
          } catch {
            throw invalidCsrf();
          }
        }
        const priorIdentity = trackingIdentityFromClaims(claims);
        identity = isSessionExpired(claims, clock())
          ? createTrackingIdentity({
            ...priorIdentity,
            sessionId: undefined,
            now: clock(),
            sessionExpiresAt: Math.min(clock() + SESSION_LIFETIME_MS, priorIdentity.visitorExpiresAt),
          })
          : priorIdentity;
      } else {
        identity = createTrackingIdentity({ siteId: tracking.siteId, now: clock() });
      }

      const visitorToken = issueVisitorToken(identity, tracking.secret, clock());
      const csrfToken = issueCsrfToken(identity, tracking.secret, clock());
      const renewalCsrfToken = tracking.tokenMode === 'cookie'
        ? issueRenewalCsrfToken(identity, tracking.secret, clock())
        : null;
      setNoStore(res);
      if (tracking.tokenMode === 'cookie') {
        const maxAge = Math.max(0, identity.visitorExpiresAt - clock());
        res.cookie(TRACKING_COOKIE_NAME, visitorToken, { ...COOKIE_OPTIONS, maxAge });
      }
      const data = {
        csrfToken,
        sessionExpiresAt: new Date(identity.sessionExpiresAt).toISOString(),
        visitorExpiresAt: new Date(identity.visitorExpiresAt).toISOString(),
      };
      if (tracking.tokenMode === 'cookie') data.renewalCsrfToken = renewalCsrfToken;
      else data.visitorToken = visitorToken;
      return res.status(201).json({ success: true, data });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/events', enforceOrigin, eventsLimiter, async (req, res, next) => {
    try {
      const schema = createTrackingEventRequestSchema({ tokenMode: tracking.tokenMode, formId: tracking.formId, now: clock() });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Request validation failed');

      const body = parsed.data;
      const claims = verifyProof(proofFromRequest(req, body));
      if (isSessionExpired(claims, clock())) throw invalidToken();

      const csrfHeader = req.get('x-tracking-csrf');
      if (typeof csrfHeader !== 'string' || !csrfHeader) throw invalidCsrf();
      try {
        verifyCsrfToken(csrfHeader, claims, tracking.secret, clock());
      } catch {
        throw invalidCsrf();
      }

      const budget = siteBudget.consume(body.events.length);
      if (!budget.allowed) {
        res.set('Retry-After', String(budget.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          error: { code: 'TRACKING_RATE_LIMITED', message: 'Tracking request limit exceeded' },
        });
      }

      const results = await trackingService.ingest(body.events, claims);
      setNoStore(res);
      return res.status(200).json({ success: true, data: { results } });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/session', enforceOrigin, (req, res, next) => {
    try {
      const schema = tracking.tokenMode === 'cookie' ? cookieWithdrawalBodySchema : localStorageWithdrawalBodySchema;
      const body = validateBody(schema, req.body ?? {});
      const claims = verifyProof(proofFromRequest(req, body));
      const csrfHeader = req.get('x-tracking-csrf');
      if (typeof csrfHeader !== 'string' || !csrfHeader) throw invalidCsrf();
      try {
        verifyCsrfToken(csrfHeader, claims, tracking.secret, clock());
      } catch {
        throw invalidCsrf();
      }

      setNoStore(res);
      if (tracking.tokenMode === 'cookie') {
        res.append(
          'Set-Cookie',
          `${TRACKING_COOKIE_NAME}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict`,
        );
      }
      return res.status(200).json({ success: true, data: { cleared: true } });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
