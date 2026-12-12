import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

const ISSUER = 'marketpulse-api';
const AUDIENCE = 'marketpulse-client';

export function issueAccessToken(userId, { secret, expiresInSeconds, authVersion = 0 }) {
  if (!Number.isInteger(authVersion) || authVersion < 0) throw new Error('JWT auth version is invalid');
  return jwt.sign({ authVersion }, secret, {
    algorithm: 'HS256',
    subject: String(userId),
    issuer: ISSUER,
    audience: AUDIENCE,
    jwtid: randomUUID(),
    expiresIn: expiresInSeconds,
  });
}

export function verifyAccessToken(token, secret) {
  const claims = jwt.verify(token, secret, {
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  if (!claims || typeof claims !== 'object' || typeof claims.sub !== 'string' || !Number.isInteger(claims.exp)) {
    throw new jwt.JsonWebTokenError('Invalid token subject');
  }
  if (claims.authVersion !== undefined && (!Number.isInteger(claims.authVersion) || claims.authVersion < 0)) {
    throw new jwt.JsonWebTokenError('Invalid token version');
  }
  return claims;
}
