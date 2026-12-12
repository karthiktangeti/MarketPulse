import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

const ISSUER = 'marketpulse-tracking';
const VISITOR_AUDIENCE = 'marketpulse-tracking-client';
const SESSION_CSRF_AUDIENCE = 'marketpulse-tracking-session-csrf';
const RENEWAL_CSRF_AUDIENCE = 'marketpulse-tracking-renewal-csrf';
const VISITOR_TOKEN_TYPE = 'tracking_visitor_session';
const SESSION_CSRF_TOKEN_TYPE = 'tracking_session_csrf';
const RENEWAL_CSRF_TOKEN_TYPE = 'tracking_renewal_csrf';
const SECOND = 1000;
export const VISITOR_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_LIFETIME_MS = 30 * 60 * 1000;

export class TrackingTokenError extends Error {
  constructor() {
    super('Tracking token is invalid');
    this.name = 'TrackingTokenError';
  }
}

function deriveCsrfSecret(secret, purpose) {
  return createHmac('sha256', secret).update(`marketpulse-tracking-${purpose}-csrf-v1`).digest();
}

function toSeconds(timestamp) {
  return Math.floor(timestamp / SECOND);
}

export function safeCompare(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function createTrackingIdentity({ siteId, visitorId = randomUUID(), sessionId = randomUUID(), companyId, now = Date.now(), visitorExpiresAt, sessionExpiresAt }) {
  const visitorExp = Math.floor((visitorExpiresAt ?? now + VISITOR_LIFETIME_MS) / SECOND) * SECOND;
  const sessionExp = Math.floor((sessionExpiresAt ?? Math.min(now + SESSION_LIFETIME_MS, visitorExp)) / SECOND) * SECOND;
  return { siteId, visitorId, sessionId, ...(companyId ? { companyId: String(companyId) } : {}), visitorExpiresAt: visitorExp, sessionExpiresAt: sessionExp };
}

export function issueVisitorToken(identity, secret, now = Date.now()) {
  const nowSeconds = toSeconds(now);
  return jwt.sign({
    tokenType: VISITOR_TOKEN_TYPE,
    siteId: identity.siteId,
    visitorId: identity.visitorId,
    sessionId: identity.sessionId,
    ...(identity.companyId ? { companyId: identity.companyId } : {}),
    sessionExp: toSeconds(identity.sessionExpiresAt),
    iat: nowSeconds,
    exp: toSeconds(identity.visitorExpiresAt),
  }, secret, {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: VISITOR_AUDIENCE,
    subject: identity.visitorId,
  });
}

export function issueCsrfToken(identity, secret, now = Date.now()) {
  const iat = toSeconds(now);
  return jwt.sign({
    tokenType: SESSION_CSRF_TOKEN_TYPE,
    siteId: identity.siteId,
    visitorId: identity.visitorId,
    sessionId: identity.sessionId,
    iat,
    exp: toSeconds(identity.sessionExpiresAt),
  }, deriveCsrfSecret(secret, 'session'), {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: SESSION_CSRF_AUDIENCE,
    subject: identity.visitorId,
  });
}

export function issueRenewalCsrfToken(identity, secret, now = Date.now(), expiresAt = identity.visitorExpiresAt) {
  const iat = toSeconds(now);
  return jwt.sign({
    tokenType: RENEWAL_CSRF_TOKEN_TYPE,
    siteId: identity.siteId,
    visitorId: identity.visitorId,
    iat,
    exp: toSeconds(Math.min(expiresAt, identity.visitorExpiresAt)),
  }, deriveCsrfSecret(secret, 'renewal'), {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: RENEWAL_CSRF_AUDIENCE,
    subject: identity.visitorId,
  });
}

export function verifyVisitorToken(token, { secret, siteId, now = Date.now() }) {
  try {
    const claims = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: VISITOR_AUDIENCE,
      clockTimestamp: toSeconds(now),
    });
    if (!claims || typeof claims !== 'object'
      || claims.tokenType !== VISITOR_TOKEN_TYPE
      || claims.siteId !== siteId
      || typeof claims.visitorId !== 'string'
      || !claims.visitorId
      || typeof claims.sessionId !== 'string'
      || !claims.sessionId
      || (claims.companyId !== undefined && !/^[a-f\d]{24}$/i.test(claims.companyId))
      || claims.sub !== claims.visitorId
      || !Number.isInteger(claims.exp)
      || !Number.isInteger(claims.sessionExp)
      || claims.sessionExp > claims.exp) {
      throw new TrackingTokenError();
    }
    return claims;
  } catch {
    throw new TrackingTokenError();
  }
}

export function verifyCsrfToken(token, visitorClaims, secret, now = Date.now()) {
  try {
    const claims = jwt.verify(token, deriveCsrfSecret(secret, 'session'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: SESSION_CSRF_AUDIENCE,
      clockTimestamp: toSeconds(now),
    });
    if (!claims || typeof claims !== 'object'
      || claims.tokenType !== SESSION_CSRF_TOKEN_TYPE
      || claims.siteId !== visitorClaims.siteId
      || claims.visitorId !== visitorClaims.visitorId
      || claims.sessionId !== visitorClaims.sessionId
      || claims.sub !== visitorClaims.visitorId) {
      throw new TrackingTokenError();
    }
    return claims;
  } catch {
    throw new TrackingTokenError();
  }
}

export function verifyRenewalCsrfToken(token, visitorClaims, secret, now = Date.now()) {
  try {
    const claims = jwt.verify(token, deriveCsrfSecret(secret, 'renewal'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: RENEWAL_CSRF_AUDIENCE,
      clockTimestamp: toSeconds(now),
    });
    if (!claims || typeof claims !== 'object'
      || claims.tokenType !== RENEWAL_CSRF_TOKEN_TYPE
      || claims.siteId !== visitorClaims.siteId
      || claims.visitorId !== visitorClaims.visitorId
      || claims.sub !== visitorClaims.visitorId
      || Object.hasOwn(claims, 'sessionId')) {
      throw new TrackingTokenError();
    }
    return claims;
  } catch {
    throw new TrackingTokenError();
  }
}

export function trackingIdentityFromClaims(claims) {
  return {
    siteId: claims.siteId,
    visitorId: claims.visitorId,
    sessionId: claims.sessionId,
    ...(claims.companyId ? { companyId: claims.companyId } : {}),
    visitorExpiresAt: claims.exp * SECOND,
    sessionExpiresAt: claims.sessionExp * SECOND,
  };
}

export function isSessionExpired(claims, now = Date.now()) {
  return claims.sessionExp <= toSeconds(now);
}

export function getTrackingTokenConstants() {
  return Object.freeze({
    issuer: ISSUER,
    visitorAudience: VISITOR_AUDIENCE,
    sessionCsrfAudience: SESSION_CSRF_AUDIENCE,
    renewalCsrfAudience: RENEWAL_CSRF_AUDIENCE,
  });
}
