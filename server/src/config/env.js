import { isIP } from 'node:net';

const NODE_ENVS = new Set(['development', 'test', 'production']);

function parseClientOrigin(value) {
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('CLIENT_URL must be a valid http(s) origin');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('CLIENT_URL must be a valid http(s) origin');
  }
  return parsed.origin;
}

function parseMongoUri(value) {
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('MONGODB_URI must be a valid MongoDB URI');
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error('MONGODB_URI must be a valid MongoDB URI');
  }
  return value;
}

function parseInteger(value, fallback, name, minimum, maximum) {
  const parsed = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function parseBoolean(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function parseTrustedProxyAddresses(value) {
  if (!value?.trim()) return Object.freeze([]);
  const addresses = value.split(',').map((address) => address.trim());
  if (addresses.some((address) => !address || isIP(address) === 0)
    || new Set(addresses).size !== addresses.length) {
    throw new Error('TRUSTED_PROXY_ADDRESSES must be a comma-separated list of unique IP addresses');
  }
  return Object.freeze(addresses);
}

function parseOrigin(value, name) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must contain a valid http(s) origin`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)
    || !parsed.hostname
    || parsed.username
    || parsed.password
    || parsed.pathname !== '/'
    || parsed.search
    || parsed.hash
    || value !== parsed.origin) {
    throw new Error(`${name} must contain an origin without credentials, path, query, or fragment`);
  }
  return parsed.origin;
}

function parseTrackingConfig(env, nodeEnv) {
  const enabled = parseBoolean(env.TRACKING_ENABLED, false, 'TRACKING_ENABLED');
  const tokenMode = env.TRACKING_TOKEN_MODE || 'cookie';
  if (!['cookie', 'localStorage'].includes(tokenMode)) {
    throw new Error('TRACKING_TOKEN_MODE must be cookie or localStorage');
  }

  const origins = env.TRACKING_ORIGINS?.trim()
    ? env.TRACKING_ORIGINS.split(',').map((origin) => parseOrigin(origin.trim(), 'TRACKING_ORIGINS'))
    : [];
  if (new Set(origins).size !== origins.length || origins.length > 1) {
    throw new Error('TRACKING_ORIGINS must contain one unique origin for the initial single-site deployment');
  }

  const siteId = env.TRACKING_SITE_ID?.trim() || null;
  if (siteId && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(siteId)) {
    throw new Error('TRACKING_SITE_ID is invalid');
  }
  const siteKey = env.TRACKING_SITE_KEY?.trim() || null;
  if (siteKey && !/^[A-Za-z0-9_-]{16,128}$/.test(siteKey)) {
    throw new Error('TRACKING_SITE_KEY must be 16 to 128 URL-safe characters');
  }
  const companyId = env.TRACKING_COMPANY_ID?.trim() || null;
  if (companyId && !/^[a-fA-F0-9]{24}$/.test(companyId)) {
    throw new Error('TRACKING_COMPANY_ID must be a MongoDB ObjectId');
  }
  const formId = env.TRACKING_FORM_ID?.trim() || null;
  if (formId && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(formId)) {
    throw new Error('TRACKING_FORM_ID must be a bounded public form identifier');
  }
  const secret = env.TRACKING_SECRET?.trim() || null;
  if (secret && secret.length < 32) {
    throw new Error('TRACKING_SECRET must be at least 32 characters');
  }
  const productionSecretFormat = secret
    && (/^[A-Za-z0-9_-]{43,}$/.test(secret) || /^[A-Fa-f0-9]{64,}$/.test(secret));
  if (nodeEnv === 'production' && secret && (
    secret.startsWith('dev-only-insecure-')
    || new Set(secret).size < 12
    || !productionSecretFormat
  )) {
    throw new Error('TRACKING_SECRET must be replaced with a production secret');
  }
  if (enabled) {
    for (const [name, value] of Object.entries({
      TRACKING_SITE_ID: siteId,
      TRACKING_SITE_KEY: siteKey,
      TRACKING_COMPANY_ID: companyId,
      TRACKING_FORM_ID: formId,
      TRACKING_SECRET: secret,
    })) {
      if (!value) throw new Error(`${name} is required when tracking is enabled`);
    }
    if (origins.length !== 1) throw new Error('TRACKING_ORIGINS must contain one origin when tracking is enabled');
    if (nodeEnv === 'production' && origins[0].startsWith('http:')) {
      throw new Error('TRACKING_ORIGINS must use HTTPS in production');
    }
    if (nodeEnv === 'production' && !productionSecretFormat) {
      throw new Error('TRACKING_SECRET must use the production secret format');
    }
  }

  return Object.freeze({
    enabled,
    tokenMode,
    siteId,
    siteKey,
    companyId,
    formId,
    secret,
    origins: Object.freeze(origins),
    indexVerifyIntervalMs: parseInteger(
      env.TRACKING_INDEX_VERIFY_INTERVAL_MS,
      30000,
      'TRACKING_INDEX_VERIFY_INTERVAL_MS',
      1000,
      30000,
    ),
    sessionRateLimitWindowMs: 60 * 1000,
    sessionRateLimitMax: 10,
    eventRateLimitWindowMs: 60 * 1000,
    eventRateLimitMax: 60,
    siteEventLimitWindowMs: 60 * 1000,
    siteEventLimitMax: 1000,
  });
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  if (!NODE_ENVS.has(nodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production');
  }

  const port = env.PORT === undefined || env.PORT === '' ? 5000 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535');
  }

  const clientUrl = parseClientOrigin(env.CLIENT_URL);
  const mongodbUri = parseMongoUri(env.MONGODB_URI?.trim());
  const jwtSecret = env.JWT_SECRET?.trim();
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET is required and must be at least 32 characters');
  }
  const productionSecretFormat = /^[A-Za-z0-9_-]{43,}$/.test(jwtSecret) || /^[A-Fa-f0-9]{64,}$/.test(jwtSecret);
  if (nodeEnv === 'production' && (
    jwtSecret.startsWith('dev-only-insecure-')
    || new Set(jwtSecret).size < 12
    || !productionSecretFormat
  )) {
    throw new Error('JWT_SECRET must be replaced with a production secret');
  }
  const jwtAccessTokenTtlSeconds = parseInteger(
    env.JWT_ACCESS_TOKEN_TTL_SECONDS,
    900,
    'JWT_ACCESS_TOKEN_TTL_SECONDS',
    60,
    86400,
  );
  const bcryptSaltRounds = parseInteger(env.BCRYPT_SALT_ROUNDS, 12, 'BCRYPT_SALT_ROUNDS', 10, 14);
  const tracking = parseTrackingConfig(env, nodeEnv);
  const trustedProxyAddresses = parseTrustedProxyAddresses(env.TRUSTED_PROXY_ADDRESSES);
  const activityRetention = Object.freeze({
    intervalMs: parseInteger(
      env.ACTIVITY_RETENTION_INTERVAL_MS,
      24 * 60 * 60 * 1000,
      'ACTIVITY_RETENTION_INTERVAL_MS',
      60 * 1000,
      7 * 24 * 60 * 60 * 1000,
    ),
    batchSize: parseInteger(env.ACTIVITY_RETENTION_BATCH_SIZE, 500, 'ACTIVITY_RETENTION_BATCH_SIZE', 1, 1000),
    maxBatchesPerRun: parseInteger(env.ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN, 20, 'ACTIVITY_RETENTION_MAX_BATCHES_PER_RUN', 1, 100),
  });
  if (nodeEnv === 'production' && !clientUrl) {
    throw new Error('CLIENT_URL is required in production');
  }
  if (nodeEnv === 'production' && !mongodbUri) {
    throw new Error('MONGODB_URI is required in production');
  }

  return Object.freeze({
    nodeEnv,
    port,
    clientUrl,
    mongodbUri,
    jwtSecret,
    jwtAccessTokenTtlSeconds,
    bcryptSaltRounds,
    tracking,
    activityRetention,
    trustedProxyAddresses,
    loginRateLimitWindowMs: 15 * 60 * 1000,
    loginRateLimitMax: 10,
    requestBodyLimit: '100kb',
    dbConnectTimeoutMs: 5000,
    shutdownTimeoutMs: 10000,
    autoIndex: nodeEnv !== 'production',
  });
}
