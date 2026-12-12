import mongoose from 'mongoose';
import { Server } from 'socket.io';
import User from '../models/User.js';
import { verifyAccessToken } from '../utils/accessToken.js';
import { readWorkspaceCookie } from '../utils/workspaceSession.js';

const userRoom = (userId) => `user:${userId}`;

export function createNotificationSocket({ httpServer, jwtSecret, clientOrigin, UserModel = User, verifyToken = verifyAccessToken, logger = { warn() {} } } = {}) {
  if (!httpServer || typeof jwtSecret !== 'string' || !jwtSecret) throw new Error('HTTP server and JWT secret are required for notifications');
  const io = new Server(httpServer, {
    cors: { origin: clientOrigin || false, methods: ['GET', 'POST'], credentials: true },
  });

  io.use(async (socket, next) => {
    try {
      const request = { headers: socket.request.headers };
      const suppliedToken = socket.handshake.auth?.token;
      const cookieToken = suppliedToken ? null : readWorkspaceCookie(request);
      if (cookieToken && socket.handshake.headers.origin !== clientOrigin) throw new Error('Unauthorized');
      const token = suppliedToken || cookieToken;
      if (typeof token !== 'string' || !token) throw new Error('Unauthorized');
      const claims = verifyToken(token, jwtSecret);
      if (!claims || typeof claims.sub !== 'string' || !mongoose.isValidObjectId(claims.sub)) throw new Error('Unauthorized');
      const userQuery = UserModel.findById(claims.sub);
      const user = typeof userQuery?.select === 'function'
        ? await userQuery.select('+authTokenVersion +mustChangePassword')
        : await userQuery;
      if (!user || user.isActive !== true || user.mustChangePassword === true
        || Number(user.authTokenVersion || 0) !== Number(claims.authVersion || 0)) throw new Error('Unauthorized');
      socket.data.userId = String(user._id);
      return next();
    } catch {
      return next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    // The only user room comes from the freshly loaded, verified database identity.
    socket.join(userRoom(socket.data.userId));
    socket.on('disconnect', () => {}); // Socket.IO removes the socket from its rooms automatically.
  });

  io.engine.on('connection_error', (error) => {
    // Deliberately omit request/auth data and tokens from logs.
    logger.warn('notification_socket_connection_error', { code: error.code });
  });

  return Object.freeze({
    io,
    async emitToUser(userId, notification) {
      if (!mongoose.isValidObjectId(String(userId))) return;
      io.to(userRoom(String(userId))).emit('notification:new', notification);
    },
    disconnectUser(userId) {
      if (!mongoose.isValidObjectId(String(userId))) return;
      io.in(userRoom(String(userId))).disconnectSockets(true);
    },
    close() {
      return new Promise((resolve) => io.close(resolve));
    },
  });
}
