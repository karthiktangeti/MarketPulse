import mongoose from 'mongoose';
import User from '../models/User.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';

const SAFE_FIELDS = '_id firstName lastName email role isActive lastLogin createdAt updatedAt';

function conflict(code, message) { return new AppError(409, code, message); }
function notFound() { return new AppError(404, 'USER_NOT_FOUND', 'User not found'); }
function forbidden() { return new AppError(403, 'FORBIDDEN', 'Insufficient permissions'); }

function toManagedUserDto(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    ...(user.lastLogin ? { lastLogin: user.lastLogin } : {}),
    ...(user.createdAt ? { createdAt: user.createdAt } : {}),
    ...(user.updatedAt ? { updatedAt: user.updatedAt } : {}),
  };
}

async function execute(query, session) {
  let current = query;
  if (session && typeof current?.session === 'function') current = current.session(session);
  if (typeof current?.exec === 'function') return current.exec();
  return current;
}

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function createUserService({ UserModel = User, startSession = () => mongoose.connection.startSession(), passwordHasher = hashPassword, passwordVerifier = verifyPassword } = {}) {
  async function ensureEmailUniquenessIndex() {
    const collection = UserModel.collection;
    // Injected stores in unit/HTTP tests model uniqueness themselves; the real Mongoose collection must prove it.
    if (typeof collection?.indexes !== 'function') return;
    let indexes;
    try { indexes = await collection.indexes(); }
    catch { throw new AppError(503, 'EMAIL_UNIQUENESS_UNAVAILABLE', 'User account creation is temporarily unavailable'); }
    const uniqueEmailIndex = indexes.some((index) => index.unique === true
      && Object.keys(index.key || {}).length === 1
      && index.key.email === 1
      && index.sparse !== true
      && index.partialFilterExpression === undefined);
    if (!uniqueEmailIndex) throw new AppError(503, 'EMAIL_UNIQUENESS_UNAVAILABLE', 'User account creation is temporarily unavailable');
  }

  async function withTransaction(work) {
    const session = await startSession();
    try {
      let result;
      await session.withTransaction(async () => { result = await work(session); });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async function requireCurrentAdmin(actorId, session) {
    const actor = await execute(UserModel.findById(actorId), session);
    if (!actor || actor.isActive !== true || actor.role !== ROLES.ADMIN) throw forbidden();
  }

  async function loadTarget(userId, session) {
    const query = UserModel.findById(userId);
    if (typeof query?.select === 'function') query.select('+mustChangePassword +adminManagementVersion');
    const user = await execute(query, session);
    if (!user) throw notFound();
    return user;
  }

  async function lockAdminSet(session) {
    let query = UserModel.findOne({ role: ROLES.ADMIN, isActive: true });
    if (typeof query?.sort === 'function') query = query.sort({ _id: 1 });
    if (typeof query?.select === 'function') query = query.select('_id');
    if (typeof query?.lean === 'function') query = query.lean();
    const anchor = await execute(query, session);
    if (!anchor) throw conflict('ACTIVE_ADMIN_REQUIRED', 'An active Admin account is required');
    const result = await UserModel.updateOne(
      { _id: anchor._id },
      { $inc: { adminManagementVersion: 1 } },
      { session },
    );
    if (!result.matchedCount && !result.n) throw notFound();
  }

  async function assertAnotherActiveAdmin(targetId, session) {
    const query = UserModel.countDocuments({
      role: ROLES.ADMIN,
      isActive: true,
      _id: { $ne: targetId },
    });
    const remaining = await execute(query, session);
    if (remaining < 1) throw conflict('LAST_ACTIVE_ADMIN', 'The last active Admin cannot be demoted or deactivated');
  }

  async function findSafeById(userId, session) {
    let query = UserModel.findById(userId);
    if (typeof query?.select === 'function') query = query.select(SAFE_FIELDS);
    if (typeof query?.lean === 'function') query = query.lean();
    return execute(query, session);
  }

  async function findUpdated(userId, update, session) {
    let query = UserModel.findOneAndUpdate(
      { _id: userId },
      update,
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    );
    if (typeof query?.select === 'function') query = query.select(SAFE_FIELDS);
    if (typeof query?.lean === 'function') query = query.lean();
    return execute(query, session);
  }

  function handleDuplicateEmail(error) {
    if (error?.code === 11000 || error?.code === 11001) {
      throw conflict('EMAIL_ALREADY_EXISTS', 'A user with this email address already exists');
    }
    throw error;
  }

  return {
    async listEligibleSalesRepresentatives({ page, limit }) {
      const filter = { role: ROLES.SALES_REPRESENTATIVE, isActive: true };
      const [totalItems, users] = await Promise.all([
        UserModel.countDocuments(filter),
        UserModel.find(filter)
          .select('_id firstName lastName')
          .sort({ firstName: 1, lastName: 1, _id: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean()
          .exec(),
      ]);
      return {
        items: users.map((user) => ({ id: String(user._id), firstName: user.firstName, lastName: user.lastName })),
        pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
      };
    },

    async listUsers({ page, limit, search, role, status }) {
      const filter = {};
      if (role) filter.role = role;
      if (status) filter.isActive = status === 'active';
      if (search) {
        const literal = new RegExp(escapeRegex(search), 'i');
        filter.$or = [{ firstName: literal }, { lastName: literal }, { email: literal }];
      }
      const [totalItems, users] = await Promise.all([
        UserModel.countDocuments(filter),
        UserModel.find(filter).select(SAFE_FIELDS).sort({ firstName: 1, lastName: 1, _id: 1 })
          .skip((page - 1) * limit).limit(limit).lean().exec(),
      ]);
      return {
        items: users.map(toManagedUserDto),
        pagination: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
      };
    },

    async getUser(userId) {
      const user = await findSafeById(userId);
      if (!user) throw notFound();
      return toManagedUserDto(user);
    },

    async createUser(input) {
      await ensureEmailUniquenessIndex();
      const existing = await UserModel.findOne({ email: input.email }).select('_id');
      if (existing) throw conflict('EMAIL_ALREADY_EXISTS', 'A user with this email address already exists');
      const passwordHash = await passwordHasher(input.temporaryPassword);
      try {
        const user = await UserModel.create({
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          passwordHash,
          role: input.role,
          isActive: true,
          mustChangePassword: true,
        });
        return toManagedUserDto(user);
      } catch (error) { handleDuplicateEmail(error); }
    },

    async updateUser(userId, input) {
      if (Object.hasOwn(input, 'email')) await ensureEmailUniquenessIndex();
      try {
        const user = await findUpdated(userId, { $set: input });
        if (!user) throw notFound();
        return toManagedUserDto(user);
      } catch (error) { handleDuplicateEmail(error); }
    },

    async changeRole(actorId, userId, role) {
      return withTransaction(async (session) => {
        await requireCurrentAdmin(actorId, session);
        const target = await loadTarget(userId, session);
        if (String(actorId) === String(userId) && role !== ROLES.ADMIN) {
          throw conflict('SELF_ROLE_CHANGE_FORBIDDEN', 'An Admin cannot demote their own account');
        }
        if (target.role === role) return toManagedUserDto(target);
        await lockAdminSet(session);
        if (target.role === ROLES.ADMIN && target.isActive && role !== ROLES.ADMIN) {
          await assertAnotherActiveAdmin(target._id, session);
        }
        const updated = await findUpdated(userId, { $set: { role }, $inc: { authTokenVersion: 1 } }, session);
        if (!updated) throw notFound();
        return toManagedUserDto(updated);
      });
    },

    async setUserActive(actorId, userId, isActive) {
      return withTransaction(async (session) => {
        await requireCurrentAdmin(actorId, session);
        const target = await loadTarget(userId, session);
        if (String(actorId) === String(userId) && !isActive) {
          throw conflict('SELF_DEACTIVATION_FORBIDDEN', 'An Admin cannot deactivate their own account');
        }
        if (target.isActive === isActive) return toManagedUserDto(target);
        await lockAdminSet(session);
        if (target.role === ROLES.ADMIN && target.isActive && !isActive) {
          await assertAnotherActiveAdmin(target._id, session);
        }
        const updated = await findUpdated(userId, { $set: { isActive }, $inc: { authTokenVersion: 1 } }, session);
        if (!updated) throw notFound();
        return toManagedUserDto(updated);
      });
    },

    async resetPassword(userId, temporaryPassword) {
      const passwordHash = await passwordHasher(temporaryPassword);
      const user = await findUpdated(userId, {
        $set: { passwordHash, mustChangePassword: true },
        $inc: { authTokenVersion: 1 },
      });
      if (!user) throw notFound();
      return toManagedUserDto(user);
    },

    async changeOwnPassword(userId, tokenVersion, { currentPassword, newPassword }) {
      const query = UserModel.findById(userId);
      if (typeof query?.select === 'function') query.select('+passwordHash +authTokenVersion +mustChangePassword');
      const user = await execute(query);
      if (!user || !user.isActive || Number(user.authTokenVersion || 0) !== Number(tokenVersion)) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      }
      let matches = false;
      try { matches = await passwordVerifier(currentPassword, user.passwordHash); } catch { matches = false; }
      if (!matches) throw new AppError(400, 'CURRENT_PASSWORD_INVALID', 'Current password is incorrect');
      const passwordHash = await passwordHasher(newPassword);
      const updated = await UserModel.findOneAndUpdate(
        { _id: userId, authTokenVersion: Number(tokenVersion), isActive: true },
        { $set: { passwordHash, mustChangePassword: false }, $inc: { authTokenVersion: 1 } },
        { new: true, runValidators: true },
      ).select('_id');
      if (!updated) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      return { passwordChanged: true, reauthenticationRequired: true };
    },
  };
}

export { toManagedUserDto };
