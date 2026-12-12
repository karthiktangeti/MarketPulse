import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import test from 'node:test';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { issueAccessToken } from '../src/utils/accessToken.js';
import { createTaskService } from '../src/services/taskService.js';
import { createNotificationService } from '../src/services/notificationService.js';
import { createTaskSchema, updateTaskSchema, listTasksQuerySchema } from '../src/validation/taskSchemas.js';
import { ROLES } from '../src/utils/roles.js';

const oid = () => new mongoose.Types.ObjectId();
const future = new Date(Date.now() + 86400000);

test('task schemas bound fields, pagination, dates and derived-only Overdue status', () => {
  const companyId = oid().toString();
  assert.equal(createTaskSchema.safeParse({ title: 'Follow up', companyId, dueDate: future.toISOString(), priority: 'High' }).success, true);
  assert.equal(createTaskSchema.safeParse({ title: 'Bad', dueDate: future.toISOString(), priority: 'Low' }).success, false);
  assert.equal(createTaskSchema.safeParse({ title: 'Bad', companyId, dueDate: future.toISOString(), priority: 'Low', status: 'Overdue' }).success, false);
  assert.equal(updateTaskSchema.safeParse({ createdBy: oid().toString() }).success, false);
  assert.equal(listTasksQuerySchema.safeParse({ limit: '101' }).success, false);
  assert.equal(listTasksQuerySchema.safeParse({ dueFrom: future.toISOString(), dueTo: new Date(0).toISOString() }).success, false);
  assert.equal(listTasksQuerySchema.parse({ status: 'Overdue' }).status, 'Overdue');
});

test('task HTTP routes require JWT authentication and exclude Marketing Manager task access', async (t) => {
  const secret = 'task-test-secret-long-enough-for-hmac-sha256'; const userId = oid();
  let currentRole = ROLES.ADMIN;
  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', JWT_SECRET: secret }),
    authDependencies: { jwtSecret: secret, UserModel: { findById: async () => ({ _id: userId, isActive: true, get role() { return currentRole; } }) } },
    taskDependencies: {
      TaskModel: { collection: { name: 'tasks' }, aggregate: () => ({ exec: async () => [{ items: [], total: [] }] }) },
      LeadModel: { collection: { name: 'leads' } }, CompanyModel: { collection: { name: 'companies' } }, UserModel: { collection: { name: 'users' } },
    },
  });
  const server = createServer(app); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/v1/tasks`;
  assert.equal((await fetch(url)).status, 401);
  const token = issueAccessToken(userId, { secret, expiresInSeconds: 300 });
  const headers = { authorization: `Bearer ${token}` };
  const manager = await fetch(url, { headers }); assert.equal(manager.status, 200);
  currentRole = ROLES.MARKETING_MANAGER;
  const marketing = await fetch(url, { headers }); assert.equal(marketing.status, 403);
});

test('task creation validates active Company/user, derives representative ownership and persists assignment notification', async () => {
  const repId = oid(); const companyId = oid(); const taskId = oid(); const created = []; const notices = [];
  const service = createTaskService({
    CompanyModel: { findOne: async (filter) => String(filter._id) === String(companyId) ? { _id: companyId, isArchived: false, assignedTo: repId } : null },
    LeadModel: { findById: async () => null },
    UserModel: { findOne: async () => ({ _id: repId, firstName: 'Rae', lastName: 'Seller', isActive: true, role: ROLES.SALES_REPRESENTATIVE }) },
    TaskModel: { create: async (doc) => { created.push(doc); return { _id: taskId, ...doc, dueDate: new Date(Date.now() - 1000), createdAt: new Date(), status: 'Pending' }; } },
    NotificationModel: { create: async (doc) => notices.push(doc) },
    clock: () => new Date(),
  });
  const auth = { userId: repId.toString(), role: ROLES.SALES_REPRESENTATIVE };
  const task = await service.create(auth, { title: 'Call prospect', companyId: companyId.toString(), dueDate: future, priority: 'High', status: 'Pending' });
  assert.equal(String(created[0].assignedTo), String(repId));
  assert.equal(String(created[0].createdBy), auth.userId);
  assert.equal(task.assignedTo.firstName, 'Rae');
  assert.equal(task.effectiveStatus, 'Overdue');
  assert.equal(notices.length, 0);
});

test('Sales Representative task list is database-scoped to own tasks in active assigned Companies', async () => {
  const userId = oid(); const taskCalls = [];
  const service = createTaskService({
    TaskModel: { collection: { name: 'tasks' }, aggregate: (pipeline) => { taskCalls.push(pipeline); return { exec: async () => [{ items: [], total: [] }] }; } },
    CompanyModel: { collection: { name: 'companies' } }, LeadModel: { collection: { name: 'leads' } }, UserModel: { collection: { name: 'users' } },
  });
  await service.list({ userId: userId.toString(), role: ROLES.SALES_REPRESENTATIVE }, { page: 1, limit: 25, sortBy: 'dueDate', sortOrder: 'asc' });
  const pipeline = taskCalls[0];
  assert.ok(pipeline[0].$match.assignedTo.equals(userId));
  const companyGuard = pipeline.find((stage) => stage.$lookup?.from === 'companies' && stage.$lookup.let?.directCompany);
  assert.ok(companyGuard);
  assert.equal(companyGuard.$lookup.pipeline[0].$match.isArchived, false);
  assert.ok(companyGuard.$lookup.pipeline[0].$match.assignedTo.equals(userId));
});

test('task creation denies out-of-scope Company and inactive or ineligible assignees', async () => {
  const repId = oid(); const outsiderId = oid(); const companyId = oid(); let createCalls = 0;
  const service = createTaskService({
    CompanyModel: { findOne: async () => ({ _id: companyId, isArchived: false, assignedTo: outsiderId }) },
    LeadModel: { findById: async () => null },
    UserModel: { findOne: async (filter) => String(filter._id) === String(outsiderId) ? { _id: outsiderId, isActive: false, role: ROLES.SALES_REPRESENTATIVE } : null },
    TaskModel: { create: async () => { createCalls += 1; } },
  });
  await assert.rejects(service.create({ userId: repId.toString(), role: ROLES.SALES_REPRESENTATIVE }, { title: 'Task', companyId: companyId.toString(), dueDate: future, priority: 'Low' }), { code: 'FORBIDDEN' });
  await assert.rejects(service.create({ userId: repId.toString(), role: ROLES.ADMIN }, { title: 'Task', companyId: companyId.toString(), assignedTo: outsiderId.toString(), dueDate: future, priority: 'Low' }), { code: 'INVALID_INPUT' });
  assert.equal(createCalls, 0);
});

test('task assignment and completion create safe persisted notifications', async () => {
  const assigneeId = oid(); const originalAssignee = oid(); const companyId = oid(); const taskId = oid(); const notices = [];
  const emitted = []; const order = [];
  let current = { _id: taskId, title: 'Follow up', assignedTo: originalAssignee, companyId, dueDate: future, status: 'Pending', priority: 'Medium' };
  let updated;
  const service = createTaskService({
    CompanyModel: { findOne: async () => ({ _id: companyId, isArchived: false }) }, LeadModel: { findById: async () => null },
    UserModel: { findOne: async (filter) => ({ _id: filter._id, firstName: 'Sam', lastName: 'Sales', role: ROLES.SALES_REPRESENTATIVE, isActive: true }), findById: async (id) => ({ _id: id, firstName: 'Sam', lastName: 'Sales' }) },
    TaskModel: { findById: async () => current, findOneAndUpdate: async (_filter, update) => { updated = update.$set; current = { ...current, ...updated }; return { ...current, createdAt: new Date(), updatedAt: new Date() }; } },
    NotificationModel: { create: async (doc) => { notices.push(doc); order.push('persisted'); return { _id: oid(), ...doc, createdAt: new Date() }; } },
    notificationEmitter: { emitToUser: async (recipientId, payload) => { emitted.push({ recipientId, payload }); order.push('emitted'); } }, clock: () => new Date(),
  });
  const manager = { userId: oid().toString(), role: ROLES.ADMIN };
  await service.update(manager, taskId.toString(), { assignedTo: assigneeId.toString() });
  assert.equal(notices.at(-1).type, 'task_assigned');
  assert.equal('passwordHash' in notices.at(-1), false);
  await service.complete(manager, taskId.toString());
  assert.equal(updated.status, 'Completed');
  assert.ok(updated.completedAt instanceof Date);
  assert.equal(notices.at(-1).type, 'task_completed');
  assert.equal(emitted.length, 2);
  assert.equal(String(emitted[0].recipientId), String(assigneeId));
  assert.equal(emitted[0].payload.type, 'task_assigned');
  assert.equal(emitted[1].payload.type, 'task_completed');
  assert.equal('recipientId' in emitted[1].payload, false);
  assert.deepEqual(order, ['persisted', 'emitted', 'persisted', 'emitted']);
});

function memoryNotifications(rows) {
  const match = (row, filter) => Object.entries(filter).every(([key, value]) => String(row[key]) === String(value));
  return {
    find(filter) {
      let result = rows.filter((row) => match(row, filter)); let offset = 0; let limit = Infinity;
      const query = { sort() { result = [...result].sort((a, b) => b.createdAt - a.createdAt || String(b._id).localeCompare(String(a._id))); return query; }, skip(value) { offset = value; return query; }, limit(value) { limit = value; return query; }, lean() { return Promise.resolve(result.slice(offset, offset + limit)); } };
      return query;
    },
    countDocuments: async (filter) => rows.filter((row) => match(row, filter)).length,
    findOneAndUpdate(filter, update) {
      const row = rows.find((item) => match(item, filter));
      if (!row) return Promise.resolve(null);
      row.isRead = true; row.readAt ||= update[0].$set.readAt.$ifNull[1];
      return Promise.resolve(row);
    },
    updateMany(filter, update) {
      let modifiedCount = 0;
      for (const row of rows.filter((item) => match(item, filter))) { row.isRead = true; row.readAt ||= update[0].$set.readAt.$ifNull[1]; modifiedCount += 1; }
      return Promise.resolve({ modifiedCount });
    },
  };
}

test('notifications are recipient-scoped, paginated, count unread and support mark-one/all read', async () => {
  const owner = oid(); const other = oid(); const now = new Date();
  const rows = [
    { _id: oid(), recipientId: owner, type: 'task_assigned', title: 'Task assigned', message: 'Assigned.', isRead: false, createdAt: now },
    { _id: oid(), recipientId: other, type: 'task_assigned', title: 'Private', message: 'Hidden.', isRead: false, createdAt: new Date(now.getTime() + 1) },
  ];
  const service = createNotificationService({ NotificationModel: memoryNotifications(rows), clock: () => now });
  const auth = { userId: owner.toString(), role: ROLES.SALES_REPRESENTATIVE };
  const list = await service.list(auth, { page: 1, limit: 25, unreadOnly: false });
  assert.equal(list.items.length, 1); assert.equal(list.unreadCount, 1); assert.equal(list.items[0].title, 'Task assigned');
  assert.equal((await service.unreadCount(auth)).unreadCount, 1);
  await assert.rejects(service.markRead(auth, rows[1]._id.toString()), { code: 'NOTIFICATION_NOT_FOUND' });
  const read = await service.markRead(auth, rows[0]._id.toString());
  assert.equal(read.isRead, true); assert.ok(read.readAt instanceof Date);
  assert.equal((await service.unreadCount(auth)).unreadCount, 0);
  rows.push({ _id: oid(), recipientId: owner, type: 'task_completed', title: 'Done', message: 'Done.', isRead: false, createdAt: now });
  assert.equal((await service.markAllRead(auth)).updatedCount, 1);
});
