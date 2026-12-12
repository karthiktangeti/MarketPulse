import mongoose from 'mongoose';
import Task from '../models/Task.js';
import Company from '../models/Company.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';
import { getEffectiveTaskStatus } from '../utils/taskStatus.js';
import { logger as defaultLogger } from '../utils/logger.js';

const TASK_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];
const notFound = () => new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
const badInput = (message) => new AppError(400, 'INVALID_INPUT', message);
const forbidden = () => new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
const id = (value) => value == null ? null : String(value._id ?? value.id ?? value);
const asObjectId = (value) => new mongoose.Types.ObjectId(value);

function run(query) { return query && typeof query.exec === 'function' ? query.exec() : Promise.resolve(query); }
function safeTask(task, assignee = null, now = new Date()) {
  const dto = {
    id: id(task._id), title: task.title, description: task.description ?? null,
    assignedTo: assignee, companyId: id(task.companyId), leadId: id(task.leadId),
    ...(task.companyName ? { companyName: task.companyName } : {}),
    dueDate: task.dueDate, status: task.status, effectiveStatus: getEffectiveTaskStatus(task, now),
    priority: task.priority, completedAt: task.completedAt ?? null,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
  };
  if (dto.companyId == null) delete dto.companyId;
  if (dto.leadId == null) delete dto.leadId;
  return dto;
}
function baseMatch(query, now) {
  const match = {};
  if (query.status === 'Overdue') { match.status = { $ne: 'Completed' }; match.dueDate = { $lt: now }; }
  else if (query.status) match.status = query.status;
  if (query.assignedTo) match.assignedTo = query.assignedTo;
  if (query.dueFrom || query.dueTo) {
    match.dueDate = { ...(match.dueDate || {}) };
    if (query.dueFrom) match.dueDate.$gte = query.dueFrom;
    if (query.dueTo) match.dueDate.$lte = query.dueTo;
  }
  return match;
}
function listPipeline(auth, query, { CompanyModel, LeadModel, UserModel }, now) {
  const match = baseMatch(query, now);
  if (auth.role === ROLES.SALES_REPRESENTATIVE) match.assignedTo = asObjectId(auth.userId);
  const pipeline = [
    { $match: match },
    { $lookup: { from: LeadModel.collection.name, localField: 'leadId', foreignField: '_id', as: '_lead' } },
  ];
  if (query.companyId) {
    pipeline.push({ $match: { $expr: { $or: [
      { $eq: ['$companyId', asObjectId(query.companyId)] },
      { $eq: [{ $arrayElemAt: ['$_lead.companyId', 0] }, asObjectId(query.companyId)] },
    ] } } });
  }
  if (auth.role === ROLES.SALES_REPRESENTATIVE) {
    pipeline.push(
      { $lookup: { from: CompanyModel.collection.name, let: { directCompany: '$companyId', leadCompany: { $arrayElemAt: ['$_lead.companyId', 0] } }, pipeline: [
        { $match: { $expr: { $or: [{ $eq: ['$_id', '$$directCompany'] }, { $eq: ['$_id', '$$leadCompany'] }] }, isArchived: false, assignedTo: asObjectId(auth.userId) } },
        { $project: { _id: 1 } },
      ], as: '_authorizedCompany' } },
      { $match: { '_authorizedCompany.0': { $exists: true } } },
    );
    // A task linked to both a Company and Lead is visible only when both relationships remain in the Rep's scope.
    pipeline.push({ $match: { $expr: { $or: [
      { $eq: ['$leadId', null] },
      { $eq: ['$companyId', null] },
      { $and: [
        { $eq: [{ $arrayElemAt: ['$_lead.companyId', 0] }, '$companyId'] },
      ] },
    ] } } });
  }
  pipeline.push(
    { $lookup: { from: CompanyModel.collection.name, let: { directCompany: '$companyId', leadCompany: { $arrayElemAt: ['$_lead.companyId', 0] } }, pipeline: [
      { $match: { $expr: { $or: [{ $eq: ['$_id', '$$directCompany'] }, { $eq: ['$_id', '$$leadCompany'] }] } } },
      { $project: { _id: 1, name: 1 } },
    ], as: '_taskCompany' } },
    { $lookup: { from: UserModel.collection.name, localField: 'assignedTo', foreignField: '_id', pipeline: [{ $project: { _id: 1, firstName: 1, lastName: 1 } }], as: '_assignee' } },
    { $sort: { [query.sortBy]: query.sortOrder === 'asc' ? 1 : -1, _id: 1 } },
    { $facet: {
      items: [
        { $skip: (query.page - 1) * query.limit }, { $limit: query.limit },
        { $project: {
          _id: 1, title: 1, description: { $ifNull: ['$description', null] }, companyId: 1, companyName: { $arrayElemAt: ['$_taskCompany.name', 0] }, leadId: 1,
          assignedTo: { $let: { vars: { u: { $arrayElemAt: ['$_assignee', 0] } }, in: { id: { $toString: '$$u._id' }, firstName: '$$u.firstName', lastName: '$$u.lastName' } } },
          dueDate: 1, status: 1, priority: 1, completedAt: 1, createdAt: 1, updatedAt: 1,
        } },
      ],
      total: [{ $count: 'count' }],
    } },
  );
  return pipeline;
}

export function createTaskService({ TaskModel = Task, CompanyModel = Company, LeadModel = Lead, UserModel = User, NotificationModel = Notification, notificationEmitter = null, clock = () => new Date(), logger = defaultLogger } = {}) {
  async function companyAndLead(auth, companyId, leadId) {
    let lead = null;
    if (leadId) {
      lead = await run(LeadModel.findOne({ _id: leadId, ...(auth.role === ROLES.SALES_REPRESENTATIVE ? { assignedTo: auth.userId } : {}) }));
      if (!lead) throw badInput('Lead was not found');
      if (companyId && id(lead.companyId) !== String(companyId)) throw badInput('Task Company must match the Lead Company');
      companyId ??= id(lead.companyId);
    }
    if (!companyId) throw badInput('A Company or Lead is required');
    const company = await run(CompanyModel.findOne({ _id: companyId, isArchived: false, ...(auth.role === ROLES.SALES_REPRESENTATIVE ? { assignedTo: auth.userId } : {}) }));
    if (!company) throw badInput('Company was not found or is archived');
    if (auth.role === ROLES.SALES_REPRESENTATIVE && id(company.assignedTo) !== auth.userId) throw forbidden();
    if (auth.role === ROLES.SALES_REPRESENTATIVE && leadId && id(lead.assignedTo) !== auth.userId) throw forbidden();
    return { company, lead, companyId };
  }
  async function validateAssignee(auth, assignedTo) {
    const targetId = auth.role === ROLES.SALES_REPRESENTATIVE ? auth.userId : assignedTo ?? auth.userId;
    if (auth.role === ROLES.SALES_REPRESENTATIVE && assignedTo && assignedTo !== auth.userId) throw forbidden();
    const user = await run(UserModel.findOne({ _id: targetId, isActive: true, role: { $in: TASK_ROLES } }));
    if (!user || user.isActive !== true || !TASK_ROLES.includes(user.role)) throw badInput('Assignee must be an active task-eligible user');
    return user;
  }
  async function taskById(auth, taskId) {
    let task;
    if (auth.role === ROLES.SALES_REPRESENTATIVE) {
      // Use a direct scoped aggregation for the requested ID; never fetch a Rep's unrelated task first.
      const pipeline = listPipeline(auth, { page: 1, limit: 1, sortBy: 'dueDate', sortOrder: 'asc' }, { CompanyModel, LeadModel, UserModel }, clock());
      pipeline[0].$match._id = asObjectId(taskId);
      const result = await run(TaskModel.aggregate(pipeline));
      task = result?.[0]?.items?.[0];
      if (!task) throw notFound();
      return task;
    }
    task = await run(TaskModel.findById(taskId));
    if (!task) throw notFound();
    return task;
  }
  async function hydrate(task, now = clock()) {
    if (task.assignedTo && typeof task.assignedTo === 'object' && task.assignedTo.firstName) {
      return safeTask(task, { id: id(task.assignedTo), firstName: task.assignedTo.firstName, lastName: task.assignedTo.lastName }, now);
    }
    const user = await run(UserModel.findById(id(task.assignedTo)));
    return safeTask(task, user ? { id: id(user._id), firstName: user.firstName, lastName: user.lastName } : null, now);
  }
  async function notify(userId, type, relatedEntityId) {
    let persisted;
    try {
      persisted = await NotificationModel.create({ recipientId: userId, type, title: type === 'task_assigned' ? 'Task assigned' : 'Task completed', message: type === 'task_assigned' ? 'A task was assigned to you.' : 'A task assigned to you was completed.', relatedEntityType: 'Task', relatedEntityId });
    } catch (error) { logger.error('task_notification_persist_failed', { type, errorName: error?.name || 'Error' }); }
    if (!persisted || !notificationEmitter?.emitToUser) return;
    const payload = {
      id: id(persisted._id), type: persisted.type, title: persisted.title, message: persisted.message,
      isRead: persisted.isRead === true, readAt: persisted.readAt ?? null,
      ...(persisted.relatedEntityType ? { relatedEntityType: persisted.relatedEntityType } : {}),
      ...(persisted.relatedEntityId ? { relatedEntityId: id(persisted.relatedEntityId) } : {}),
      createdAt: persisted.createdAt,
    };
    try { await notificationEmitter.emitToUser(id(persisted.recipientId) || String(userId), payload); }
    catch (error) { logger.warn('task_notification_delivery_failed', { type, errorName: error?.name || 'Error' }); }
  }
  return Object.freeze({
    async list(auth, query) {
      if (auth.role === ROLES.MARKETING_MANAGER) throw forbidden();
      const effectiveQuery = { ...query };
      if (auth.role === ROLES.SALES_REPRESENTATIVE && query.assignedTo && query.assignedTo !== auth.userId) {
        return { items: [], pagination: { page: query.page, limit: query.limit, totalItems: 0, totalPages: 0 } };
      }
      const result = await run(TaskModel.aggregate(listPipeline(auth, effectiveQuery, { CompanyModel, LeadModel, UserModel }, clock())));
      const page = result?.[0] || { items: [], total: [] };
      const items = (page.items || []).map((task) => safeTask(task, task.assignedTo, clock()));
      const totalItems = page.total?.[0]?.count || 0;
      return { items, pagination: { page: query.page, limit: query.limit, totalItems, totalPages: Math.ceil(totalItems / query.limit) } };
    },
    async getById(auth, taskId) {
      if (auth.role === ROLES.MARKETING_MANAGER) throw forbidden();
      return hydrate(await taskById(auth, taskId));
    },
    async create(auth, data) {
      if (auth.role === ROLES.MARKETING_MANAGER) throw forbidden();
      const { companyId, leadId } = data;
      await companyAndLead(auth, companyId, leadId);
      const user = await validateAssignee(auth, data.assignedTo);
      const task = await TaskModel.create({
        title: data.title, ...(data.description != null ? { description: data.description } : {}),
        assignedTo: user._id, ...(companyId ? { companyId } : {}), ...(leadId ? { leadId } : {}),
        dueDate: data.dueDate, status: data.status, priority: data.priority, createdBy: auth.userId,
        ...(data.status === 'Completed' ? { completedAt: clock() } : {}),
      });
      if (id(user._id) !== auth.userId) await notify(user._id, 'task_assigned', task._id);
      if (data.status === 'Completed') await notify(user._id, 'task_completed', task._id);
      return safeTask(task, { id: id(user._id), firstName: user.firstName, lastName: user.lastName }, clock());
    },
    async update(auth, taskId, data) {
      if (auth.role === ROLES.MARKETING_MANAGER) throw forbidden();
      const current = await taskById(auth, taskId);
      const nextCompanyId = Object.hasOwn(data, 'companyId') ? data.companyId : current.companyId;
      const nextLeadId = Object.hasOwn(data, 'leadId') ? data.leadId : current.leadId;
      if (!nextCompanyId && !nextLeadId) throw badInput('A Company or Lead is required');
      await companyAndLead(auth, nextCompanyId, nextLeadId);
      const user = data.assignedTo ? await validateAssignee(auth, data.assignedTo) : null;
      const nextAssigneeId = user?._id ?? current.assignedTo;
      const update = { ...data, assignedTo: nextAssigneeId };
      delete update.companyId; delete update.leadId;
      if (Object.hasOwn(data, 'companyId')) update.companyId = data.companyId;
      if (Object.hasOwn(data, 'leadId')) update.leadId = data.leadId;
      if (data.status === 'Completed' && current.status !== 'Completed') update.completedAt = clock();
      else if (data.status && data.status !== 'Completed') update.completedAt = null;
      const filter = { _id: taskId, ...(auth.role === ROLES.SALES_REPRESENTATIVE ? { assignedTo: auth.userId } : {}) };
      const saved = await run(TaskModel.findOneAndUpdate(filter, { $set: update }, { new: true, runValidators: true }));
      if (!saved) throw notFound();
      if (user && id(current.assignedTo) !== id(user._id)) await notify(user._id, 'task_assigned', taskId);
      if (data.status === 'Completed' && current.status !== 'Completed') await notify(id(current.assignedTo), 'task_completed', taskId);
      return hydrate(saved);
    },
    async complete(auth, taskId) {
      return this.update(auth, taskId, { status: 'Completed' });
    },
  });
}
