import { ALLOWED_ROLES } from '../utils/roles.js';

export function authorizeRoles(...roles) {
  const requiredRoles = new Set(roles);
  return function authorize(req, res, next) {
    if (!req.auth) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
    }
    if (!ALLOWED_ROLES.includes(req.auth.role) || !requiredRoles.has(req.auth.role)) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
      });
    }
    return next();
  };
}
