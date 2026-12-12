import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import User from '../models/User.js';
import { createAuthenticate } from '../middleware/authenticate.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { issueAccessToken, verifyAccessToken } from '../utils/accessToken.js';
import { hashPassword, isValidPasswordInput, verifyPassword } from '../utils/password.js';
import { ALLOWED_ROLES, ROLES } from '../utils/roles.js';
import { toSafeUserProfile } from '../utils/userProfile.js';
import { clearWorkspaceCookie, issueWorkspaceCsrfToken, workspaceCookieOptions } from '../utils/workspaceSession.js';
import { createUserService } from '../services/userService.js';
import { changeOwnPasswordSchema, validateUserInput } from '../validation/userSchemas.js';

function invalidLogin(res) {
  return res.status(401).json({
    success: false,
    error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
  });
}

function validEmail(value) {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function validLoginBody(body) {
  return body !== null
    && typeof body === 'object'
    && !Array.isArray(body)
    && validEmail(body.email)
    && isValidPasswordInput(body.password);
}

function hasAllowedWorkspaceOrigin(req, config) {
  const origin = req.get('origin');
  return !origin || origin === config.clientUrl;
}

const dummyPasswordHashes = new Map();

function getDummyPasswordHash(saltRounds) {
  if (!dummyPasswordHashes.has(saltRounds)) {
    dummyPasswordHashes.set(saltRounds, hashPassword('marketpulse-invalid-login-dummy', saltRounds));
  }
  return dummyPasswordHashes.get(saltRounds);
}

export function createAuthRouter({
  config,
  UserModel = User,
  passwordVerifier = verifyPassword,
  tokenIssuer = issueAccessToken,
  logoutSession = async () => {},
  rateLimitOptions = {},
  userManagementDependencies = {},
}) {
  const router = Router();
  const authenticate = createAuthenticate({ UserModel, jwtSecret: config.jwtSecret });
  const userService = createUserService({
    UserModel,
    ...userManagementDependencies,
    passwordHasher: (password) => hashPassword(password, config.bcryptSaltRounds),
    passwordVerifier,
  });
  const dummyPasswordHashPromise = getDummyPasswordHash(config.bcryptSaltRounds);
  const loginLimiter = rateLimit({
    windowMs: config.loginRateLimitWindowMs,
    limit: config.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    ...rateLimitOptions,
    handler: (_req, res) => res.status(429).json({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Please try again later.' },
    }),
  });

  router.post('/login', loginLimiter, async (req, res) => {
    if (!hasAllowedWorkspaceOrigin(req, config)) {
      return res.status(403).json({ success: false, error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Request origin is not allowed' } });
    }
    if (!validLoginBody(req.body)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_AUTH_INPUT', message: 'A valid email and password are required' },
      });
    }

    const email = req.body.email.trim().toLowerCase();
    const dummyPasswordHash = await dummyPasswordHashPromise;
    const user = await UserModel.findOne({ email }).select('+passwordHash +authTokenVersion +mustChangePassword');
    let passwordMatches = false;
    try {
      passwordMatches = await passwordVerifier(req.body.password, user?.passwordHash || dummyPasswordHash);
    } catch {
      return invalidLogin(res);
    }
    if (!user || !user.isActive || !passwordMatches) return invalidLogin(res);

    const token = tokenIssuer(user._id, {
      secret: config.jwtSecret,
      expiresInSeconds: config.jwtAccessTokenTtlSeconds,
      authVersion: Number(user.authTokenVersion || 0),
    });
    const claims = verifyAccessToken(token, config.jwtSecret);
    const csrfToken = issueWorkspaceCsrfToken(token, claims, config.jwtSecret);
    res.set('Cache-Control', 'no-store');
    res.cookie('marketpulse_workspace_session', token, workspaceCookieOptions({
      nodeEnv: config.nodeEnv,
      maxAge: config.jwtAccessTokenTtlSeconds * 1000,
    }));
    return res.status(200).json({
      success: true,
      data: {
        expiresIn: config.jwtAccessTokenTtlSeconds,
        csrfToken,
        passwordChangeRequired: user.mustChangePassword === true,
        user: toSafeUserProfile(user),
      },
    });
  });

  router.get('/me', authenticate, async (req, res) => {
    const userQuery = UserModel.findById(req.auth.userId);
    const user = typeof userQuery?.select === 'function'
      ? await userQuery.select('+mustChangePassword')
      : await userQuery;
    if (!user || !user.isActive) return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
    const csrfToken = issueWorkspaceCsrfToken(req.auth.accessToken, req.auth.tokenClaims, config.jwtSecret);
    res.set('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: { user: toSafeUserProfile(user), csrfToken, passwordChangeRequired: user.mustChangePassword === true } });
  });

  router.post('/password', authenticate, validateUserInput(changeOwnPasswordSchema, 'body'), async (req, res) => {
    const result = await userService.changeOwnPassword(
      req.auth.userId,
      req.auth.tokenClaims.authVersion,
      req.validated.body,
    );
    await logoutSession(req.auth.userId);
    clearWorkspaceCookie(res, config.nodeEnv);
    res.set('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, data: result });
  });

  router.post('/logout', authenticate, async (req, res) => {
    await UserModel.updateOne({ _id: req.auth.userId }, { $inc: { authTokenVersion: 1 } });
    await logoutSession(req.auth.userId);
    clearWorkspaceCookie(res, config.nodeEnv);
    return res.status(200).json({ success: true, data: { loggedOut: true } });
  });

  return { router, authenticate };
}

export function createRoleDemoRouter({ authenticate }) {
  const router = Router();
  router.get('/authenticated', authenticate, authorizeRoles(...ALLOWED_ROLES), (_req, res) => res.json({ success: true, data: { access: 'authenticated' } }));
  router.get('/admin', authenticate, authorizeRoles(ROLES.ADMIN), (_req, res) => res.json({ success: true, data: { access: ROLES.ADMIN } }));
  router.get('/sales-manager', authenticate, authorizeRoles(ROLES.SALES_MANAGER), (_req, res) => res.json({ success: true, data: { access: ROLES.SALES_MANAGER } }));
  router.get('/sales-representative', authenticate, authorizeRoles(ROLES.SALES_REPRESENTATIVE), (_req, res) => res.json({ success: true, data: { access: ROLES.SALES_REPRESENTATIVE } }));
  router.get('/marketing-manager', authenticate, authorizeRoles(ROLES.MARKETING_MANAGER), (_req, res) => res.json({ success: true, data: { access: ROLES.MARKETING_MANAGER } }));
  return router;
}
