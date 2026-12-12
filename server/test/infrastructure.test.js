import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { loadConfig } from '../src/config/env.js';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { createShutdownHandler } from '../src/utils/shutdown.js';

const config = loadConfig({
  NODE_ENV: 'test',
  PORT: '0',
  CLIENT_URL: 'http://localhost:5173',
  JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
});
const silentLogger = { info() {}, warn() {}, error() {} };

async function withServer(app, callback) {
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`, server);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

function responseRecorder() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('application construction does not start a listening server', () => {
  const app = createApp({ config, logger: silentLogger });
  assert.equal(typeof app, 'function');
});

test('legacy health and liveness endpoints respond without a database', async () => {
  const app = createApp({ config, databaseStatus: () => false, logger: silentLogger });
  await withServer(app, async (origin) => {
    const health = await fetch(`${origin}/api/v1/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      success: true,
      message: 'MarketPulse API is running',
      data: { status: 'healthy' },
    });

    const live = await fetch(`${origin}/api/v1/health/live`);
    assert.equal(live.status, 200);
    assert.deepEqual(await live.json(), { success: true, data: { status: 'alive' } });
  });
});

test('readiness returns 503 disconnected and 200 connected', async () => {
  const disconnectedApp = createApp({ config, databaseStatus: () => false, logger: silentLogger });
  await withServer(disconnectedApp, async (origin) => {
    const response = await fetch(`${origin}/api/v1/health/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      success: false,
      data: {
        status: 'not_ready',
        dependencies: { database: 'disconnected', trackingIngestion: 'unavailable' },
        trackingIndexVerifiedAt: null,
        trackingIngestionReason: 'tracking_disabled',
      },
    });
  });

  const connectedApp = createApp({ config, databaseStatus: () => true, logger: silentLogger });
  await withServer(connectedApp, async (origin) => {
    const response = await fetch(`${origin}/api/v1/health/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: {
        status: 'ready',
        dependencies: { database: 'connected', trackingIngestion: 'unavailable' },
        trackingIndexVerifiedAt: null,
        trackingIngestionReason: 'tracking_disabled',
      },
    });
  });
});

test('unknown routes use the standard JSON error envelope', async () => {
  const app = createApp({ config, logger: silentLogger });
  await withServer(app, async (origin) => {
    const response = await fetch(`${origin}/api/v1/not-a-route`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
  });
});

test('malformed JSON returns a sanitized 400 response', async () => {
  const app = createApp({ config, logger: silentLogger });
  await withServer(app, async (origin) => {
    const response = await fetch(`${origin}/api/v1/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      success: false,
      error: { code: 'MALFORMED_JSON', message: 'Malformed JSON request' },
    });
  });
});

test('production error handler does not expose internal messages or stacks', () => {
  const logs = [];
  const handler = createErrorHandler({ nodeEnv: 'production', logger: { error: (...args) => logs.push(args) } });
  const response = responseRecorder();
  const error = new Error('mongodb://user:password@private-host/secret');
  error.stack = 'secret stack trace';
  handler(error, {}, response, () => {});
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.body, {
    success: false,
    error: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' },
  });
  assert.equal(JSON.stringify(response.body).includes('secret'), false);
  assert.equal(JSON.stringify(logs).includes('password'), false);
});

test('configuration validates env values and selects safe index policy', () => {
  const development = loadConfig({ NODE_ENV: 'development', CLIENT_URL: 'http://localhost:5173', JWT_SECRET: 'test-only-secret-with-at-least-32-characters' });
  assert.equal(development.mongodbUri, null);
  assert.equal(development.autoIndex, true);
  const secret = 'test-only-secret-with-at-least-32-characters';
  assert.throws(() => loadConfig({ NODE_ENV: 'production', CLIENT_URL: 'https://marketpulse.example', JWT_SECRET: secret }), /MONGODB_URI is required/);
  assert.throws(() => loadConfig({ NODE_ENV: 'development', MONGODB_URI: 'https://not-mongodb.example', JWT_SECRET: secret }), /valid MongoDB URI/);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', PORT: 'not-a-port', JWT_SECRET: secret }), /PORT must be/);
  assert.equal(loadConfig({ NODE_ENV: 'production', CLIENT_URL: 'https://marketpulse.example', MONGODB_URI: 'mongodb://db.example/marketpulse', JWT_SECRET: secret }).autoIndex, false);
});

test('database connection attempts are coalesced and failures do not log the URI', async () => {
  const originalConnect = mongoose.connect;
  const uri = 'mongodb://user:password@private-host/secret';
  let attempts = 0;
  const logs = [];
  const logger = { info: (...args) => logs.push(args), warn: (...args) => logs.push(args), error: (...args) => logs.push(args) };
  mongoose.connect = async () => {
    attempts += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    throw new Error(uri);
  };
  try {
    const dbConfig = { mongodbUri: uri, autoIndex: true, dbConnectTimeoutMs: 1 };
    const first = connectDatabase(dbConfig, logger);
    const second = connectDatabase(dbConfig, logger);
    assert.equal(first, second);
    assert.equal(await first, false);
    assert.equal(attempts, 1);
    assert.equal(JSON.stringify(logs).includes('password'), false);
    assert.equal(await connectDatabase({ ...dbConfig, mongodbUri: null }, logger), false);
  } finally {
    mongoose.connect = originalConnect;
  }
});

test('graceful shutdown closes HTTP and disconnects only once', async () => {
  const server = createServer((_req, res) => res.end('ok'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let disconnects = 0;
  const shutdown = createShutdownHandler({
    server,
    disconnect: async () => { disconnects += 1; },
    logger: silentLogger,
    timeoutMs: 100,
  });
  await Promise.all([shutdown(), shutdown()]);
  assert.equal(server.listening, false);
  assert.equal(disconnects, 1);
});

test('request logs omit query strings and request data; security headers are set', async () => {
  const entries = [];
  const logger = { info: (event, metadata) => entries.push({ event, metadata }), warn() {}, error() {} };
  const app = createApp({ config, logger });
  await withServer(app, async (origin) => {
    const response = await fetch(`${origin}/api/v1/health?token=do-not-log`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  });
  assert.equal(JSON.stringify(entries).includes('do-not-log'), false);
  assert.deepEqual(Object.keys(entries[0].metadata).sort(), ['durationMs', 'method', 'status']);
});
