import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import mongoose from 'mongoose';
import test from 'node:test';
import { createNotificationSocket } from '../src/socket/notificationSocket.js';
import { issueAccessToken } from '../src/utils/accessToken.js';

const secret = 'notification-socket-test-secret-long-enough';
const id = () => new mongoose.Types.ObjectId();
const clientRequire = createRequire(new URL('../../client/package.json', import.meta.url));
const { io: clientIo } = clientRequire('socket.io-client');
function makeHarness(users) {
  const httpServer = createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
  const socketServer = createNotificationSocket({
    httpServer, jwtSecret: secret, clientOrigin: 'http://localhost:5173',
    UserModel: { findById: async (userId) => users.find((user) => String(user._id) === String(userId)) || null },
    logger: { warn() {} },
  });
  return { httpServer, socketServer };
}
function listen(server) { return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); }
function connect(url, token) {
  const socket = clientIo(url, { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, timeout: 2000 });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => { socket.close(); reject(error); });
  });
}
const token = (userId) => issueAccessToken(userId, { secret, expiresInSeconds: 300 });

test('Socket.IO rejects missing, invalid, deleted, and inactive-user credentials', async (t) => {
  const activeId = id(); const inactiveId = id();
  const { httpServer, socketServer } = makeHarness([{ _id: activeId, isActive: true }, { _id: inactiveId, isActive: false }]);
  await listen(httpServer);
  t.after(async () => { await socketServer.close(); });
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  await assert.rejects(connect(url, null), /Unauthorized/);
  await assert.rejects(connect(url, 'not-a-jwt'), /Unauthorized/);
  await assert.rejects(connect(url, token(id())), /Unauthorized/);
  await assert.rejects(connect(url, token(inactiveId)), /Unauthorized/);
  const valid = await connect(url, token(activeId));
  assert.ok(socketServer.io.sockets.adapter.rooms.get(`user:${activeId}`).has(valid.id));
  valid.disconnect();
});

test('verified sockets join private rooms; notification delivery cannot cross users or client-selected rooms', async (t) => {
  const userA = id(); const userB = id();
  const { httpServer, socketServer } = makeHarness([{ _id: userA, isActive: true }, { _id: userB, isActive: true }]);
  await listen(httpServer);
  t.after(async () => { await socketServer.close(); });
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const [clientA, clientB] = await Promise.all([connect(url, token(userA)), connect(url, token(userB))]);
  const deliveredA = []; const deliveredB = [];
  clientA.on('notification:new', (notification) => deliveredA.push(notification));
  clientB.on('notification:new', (notification) => deliveredB.push(notification));
  clientA.emit('join-room', `user:${userB}`);
  clientA.emit('join', `user:${userB}`);
  socketServer.emitToUser(userA, { id: 'n-a', title: 'Task assigned', message: 'A task was assigned.' });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(deliveredA.length, 1);
  assert.equal(deliveredB.length, 0);
  assert.equal(deliveredA[0].id, 'n-a');
  assert.equal(socketServer.io.sockets.adapter.rooms.get(`user:${userA}`).size, 1);
  assert.equal(socketServer.io.sockets.adapter.rooms.get(`user:${userB}`).size, 1);
  const disconnect = new Promise((resolve) => clientA.once('disconnect', resolve));
  clientA.disconnect();
  await disconnect;
  const userARoom = `user:${userA}`;
  const deadline = Date.now() + 1000;
  while (socketServer.io.sockets.adapter.rooms.get(userARoom)?.size && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(socketServer.io.sockets.adapter.rooms.get(userARoom)?.size || 0, 0);
  clientB.disconnect();
});

test('restored browser sessions authenticate notification sockets through the workspace HttpOnly cookie and exact Origin', async (t) => {
  const userId = id();
  const { httpServer, socketServer } = makeHarness([{ _id: userId, isActive: true }]);
  await listen(httpServer);
  t.after(async () => { await socketServer.close(); });
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const socket = clientIo(url, {
    transports: ['websocket'], reconnection: false, timeout: 2000,
    extraHeaders: {
      origin: 'http://localhost:5173',
      cookie: `marketpulse_workspace_session=${token(userId)}`,
    },
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  assert.equal(socketServer.io.sockets.adapter.rooms.get(`user:${userId}`).has(socket.id), true);
  socket.disconnect();
});
