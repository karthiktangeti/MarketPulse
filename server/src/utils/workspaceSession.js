import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const AUTH_SESSION_COOKIE = 'marketpulse_workspace_session';

export function workspaceCookieOptions({ nodeEnv, maxAge } = {}) {
  return {
    httpOnly: true,
    secure: nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
  };
}

export function clearWorkspaceCookie(res, nodeEnv) {
  res.cookie(AUTH_SESSION_COOKIE, '', {
    ...workspaceCookieOptions({ nodeEnv, maxAge: 0 }),
    expires: new Date(0),
  });
}

export function readWorkspaceCookie(req) {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  const values = [];
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator >= 0 && part.slice(0, separator).trim() === AUTH_SESSION_COOKIE) {
      values.push(part.slice(separator + 1).trim());
    }
  }
  return values.length === 1 && values[0] ? values[0] : null;
}

const fingerprint = (accessToken) => createHash('sha256').update(accessToken).digest('hex');

export function issueWorkspaceCsrfToken(accessToken, claims, secret) {
  return jwt.sign({ purpose: 'workspace-csrf', sub: claims.sub, fingerprint: fingerprint(accessToken), exp: claims.exp }, secret, {
    algorithm: 'HS256', issuer: 'marketpulse-api', audience: 'marketpulse-client',
  });
}

export function verifyWorkspaceCsrfToken(csrfToken, accessToken, claims, secret) {
  if (typeof csrfToken !== 'string' || !csrfToken || typeof accessToken !== 'string') return false;
  try {
    const csrfClaims = jwt.verify(csrfToken, secret, {
      algorithms: ['HS256'], issuer: 'marketpulse-api', audience: 'marketpulse-client',
    });
    const expected = Buffer.from(fingerprint(accessToken));
    const actual = Buffer.from(typeof csrfClaims?.fingerprint === 'string' ? csrfClaims.fingerprint : '');
    return csrfClaims?.purpose === 'workspace-csrf'
      && csrfClaims.sub === claims.sub
      && csrfClaims.exp === claims.exp
      && expected.length === actual.length
      && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
