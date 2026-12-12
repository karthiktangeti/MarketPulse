import mongoose from 'mongoose';
import { verifyAccessToken } from '../utils/accessToken.js';
import { AppError } from '../utils/appError.js';
import { readWorkspaceCookie, verifyWorkspaceCsrfToken } from '../utils/workspaceSession.js';

function unauthorized(res) {
  return res.status(401).json({
    success: false,
    error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
  });
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createAuthenticate({ UserModel, jwtSecret, verifyToken = verifyAccessToken, verifyCsrf = verifyWorkspaceCsrfToken }) {
  return async function authenticate(req, res, next) {
    const authorization = req.get('authorization') || '';
    const bearerMatch = authorization ? /^Bearer ([^\s]+)$/i.exec(authorization) : null;
    if (authorization && !bearerMatch) return unauthorized(res);
    const cookieToken = bearerMatch ? null : readWorkspaceCookie(req);
    const accessToken = bearerMatch?.[1] || cookieToken;
    if (!accessToken) return unauthorized(res);

    let claims;
    try {
      claims = verifyToken(accessToken, jwtSecret);
    } catch {
      return unauthorized(res);
    }
    if (!mongoose.isValidObjectId(claims.sub)) return unauthorized(res);

    try {
      const userQuery = UserModel.findById(claims.sub);
      const user = typeof userQuery?.select === 'function'
        ? await userQuery.select('+authTokenVersion +mustChangePassword')
        : await userQuery;
      if (!user || !user.isActive || Number(user.authTokenVersion || 0) !== Number(claims.authVersion || 0)) return unauthorized(res);
      const authMethod = bearerMatch ? 'bearer' : 'cookie';
      if (authMethod === 'cookie' && STATE_CHANGING_METHODS.has(req.method)
        && !verifyCsrf(req.get('x-csrf-token'), accessToken, claims, jwtSecret)) {
        return next(new AppError(403, 'CSRF_TOKEN_INVALID', 'A valid CSRF token is required'));
      }
      req.auth = {
        userId: String(user._id),
        role: user.role,
        authMethod,
        accessToken,
        tokenClaims: claims,
        mustChangePassword: user.mustChangePassword === true,
      };
      if (req.auth.mustChangePassword && !isPasswordChangeRoute(req)) {
        return res.status(403).json({
          success: false,
          error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'Change your temporary password to continue' },
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function isPasswordChangeRoute(req) {
  const path = String(req.originalUrl || '').split('?')[0];
  return path === '/api/v1/auth/me'
    || path === '/api/v1/auth/logout'
    || path === '/api/v1/auth/password';
}
