import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import mongoose from 'mongoose';
import { AppError, badRequest, companyNotFound } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';

const MANAGERS = new Set([ROLES.ADMIN, ROLES.SALES_MANAGER]);
const LEAD_NOT_FOUND = () => new AppError(404, 'LEAD_NOT_FOUND', 'Lead not found');
const NOTE_LIMIT = () => new AppError(409, 'LEAD_NOTE_LIMIT_REACHED', 'Lead has reached the 100-note limit');
const MUTABLE_FIELDS = ['title', 'contactId', 'status', 'estimatedValue', 'nextFollowUpAt'];

function execute(query, { projection, session, lean = true } = {}) {
  let result = query;
  if (projection && typeof result.select === 'function') result = result.select(projection);
  if (session && typeof result.session === 'function') result = result.session(session);
  if (lean && result && typeof result.lean === 'function') result = result.lean();
  return result && typeof result.exec === 'function' ? result.exec() : Promise.resolve(result);
}

function idOf(value) {
  if (value === null || value === undefined) return null;
  return String(value._id ?? value.id ?? value);
}

function companyScope(auth, companyId) {
  const filter = { _id: companyId, isArchived: false };
  if (auth.role === ROLES.SALES_REPRESENTATIVE) filter.assignedTo = auth.userId;
  return filter;
}

function leadScope(auth, companyIds, leadId) {
  const filter = { companyId: { $in: companyIds } };
  if (leadId) filter._id = leadId;
  if (auth.role === ROLES.SALES_REPRESENTATIVE) filter.assignedTo = auth.userId;
  return filter;
}

async function accessibleCompanyIds(CompanyModel, auth, { write = false, companyId, session } = {}) {
  const filter = {};
  if (companyId) filter._id = companyId;
  if (write || auth.role === ROLES.SALES_REPRESENTATIVE) filter.isArchived = false;
  if (auth.role === ROLES.SALES_REPRESENTATIVE) filter.assignedTo = auth.userId;
  return execute(CompanyModel.distinct('_id', filter), { session });
}

function leadSearchFilter(query) {
  const filter = {};
  if (query.contactId) filter.contactId = query.contactId;
  if (query.assignedTo) filter.assignedTo = query.assignedTo;
  if (query.status) filter.status = query.status;
  if (query.nextFollowUpFrom || query.nextFollowUpTo) {
    filter.nextFollowUpAt = {};
    if (query.nextFollowUpFrom) filter.nextFollowUpAt.$gte = query.nextFollowUpFrom;
    if (query.nextFollowUpTo) filter.nextFollowUpAt.$lte = query.nextFollowUpTo;
  }
  if (query.search) {
    const literal = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.title = new RegExp(literal, 'i');
  }
  return filter;
}

function sortForQuery(query) {
  return { [query.sortBy]: query.sortOrder === 'asc' ? 1 : -1, _id: 1 };
}

function setOrUnset(data, fields) {
  const $set = {};
  const $unset = {};
  for (const field of fields) {
    if (!Object.hasOwn(data, field) || data[field] === undefined) continue;
    if (data[field] === null) $unset[field] = 1;
    else $set[field] = data[field];
  }
  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  if (!Object.keys(update).length) throw badRequest('No editable fields were provided');
  return update;
}

async function loadUserMap(UserModel, leads, session) {
  const ids = new Set();
  for (const lead of leads) {
    if (lead.assignedTo) ids.add(idOf(lead.assignedTo));
    for (const note of lead.notes || []) if (note.author) ids.add(idOf(note.author));
  }
  if (!ids.size) return new Map();
  const users = await execute(UserModel.find({ _id: { $in: [...ids] } }), {
    projection: '_id firstName lastName', session,
  });
  return new Map((users || []).map((user) => [String(user._id), {
    id: String(user._id), firstName: user.firstName, lastName: user.lastName,
  }]));
}

function leadDto(lead, users) {
  const dto = {
    id: String(lead._id),
    title: lead.title,
    companyId: String(lead.companyId),
    assignedTo: users.get(idOf(lead.assignedTo)) || null,
    status: lead.status,
    notes: (lead.notes || []).map((note) => ({
      text: note.text,
      author: users.get(idOf(note.author)) || { id: idOf(note.author), firstName: '', lastName: '' },
      createdAt: note.createdAt,
    })),
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
  };
  if (lead.contactId !== undefined && lead.contactId !== null) dto.contactId = String(lead.contactId);
  if (lead.estimatedValue !== undefined && lead.estimatedValue !== null) dto.estimatedValue = lead.estimatedValue;
  if (lead.nextFollowUpAt !== undefined && lead.nextFollowUpAt !== null) dto.nextFollowUpAt = lead.nextFollowUpAt;
  return dto;
}

async function mapLead(UserModel, lead, session) {
  const users = await loadUserMap(UserModel, [lead], session);
  return leadDto(lead, users);
}

async function withWriteTransaction(startSession, work) {
  const session = await startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

async function coordinateCompanyWrite(CompanyModel, auth, companyId, session, notFound) {
  const filter = companyScope(auth, companyId);
  const company = await execute(CompanyModel.findOne(filter), { projection: '_id', session });
  if (!company) throw notFound();
  const result = await CompanyModel.updateOne(filter, { $inc: { __v: 1 } }, { session });
  if (result.matchedCount === 0) throw notFound();
}

async function eligibleAssignee(UserModel, userId, session) {
  const user = await execute(UserModel.findOne({
    _id: userId, isActive: true, role: ROLES.SALES_REPRESENTATIVE,
  }), { projection: '_id firstName lastName', session });
  if (!user) throw badRequest('assignedTo must identify an active Sales Representative');
  return user;
}

async function validateContactCompany(ContactModel, contactId, companyId, session, errorFactory) {
  if (contactId === undefined || contactId === null) return;
  const contact = await execute(ContactModel.findOne({ _id: contactId, companyId }), { projection: '_id', session });
  if (!contact) throw errorFactory();
}

export function createLeadService({
  LeadModel = Lead,
  CompanyModel = Company,
  ContactModel = Contact,
  UserModel = User,
  startSession = () => mongoose.connection.startSession(),
} = {}) {
  return {
    async list(auth, query) {
      const companyIds = await accessibleCompanyIds(CompanyModel, auth, { companyId: query.companyId });
      if (!companyIds?.length) return { items: [], pagination: { page: query.page, limit: query.limit, totalItems: 0, totalPages: 0 } };
      const requestedOtherAssignee = auth.role === ROLES.SALES_REPRESENTATIVE
        && query.assignedTo && String(query.assignedTo) !== String(auth.userId);
      if (requestedOtherAssignee) return { items: [], pagination: { page: query.page, limit: query.limit, totalItems: 0, totalPages: 0 } };
      const filter = { ...leadSearchFilter(query), ...leadScope(auth, companyIds) };
      if (auth.role !== ROLES.SALES_REPRESENTATIVE && query.assignedTo) filter.assignedTo = query.assignedTo;
      const skip = (query.page - 1) * query.limit;
      const [totalItems, rows] = await Promise.all([
        LeadModel.countDocuments(filter),
        LeadModel.find(filter).sort(sortForQuery(query)).skip(skip).limit(query.limit).exec(),
      ]);
      const users = await loadUserMap(UserModel, rows);
      return {
        items: rows.map((row) => leadDto(row, users)),
        pagination: { page: query.page, limit: query.limit, totalItems, totalPages: Math.ceil(totalItems / query.limit) },
      };
    },

    async getById(auth, leadId) {
      const companyIds = await accessibleCompanyIds(CompanyModel, auth);
      if (!companyIds?.length) throw LEAD_NOT_FOUND();
      const lead = await execute(LeadModel.findOne(leadScope(auth, companyIds, leadId)));
      if (!lead) throw LEAD_NOT_FOUND();
      return mapLead(UserModel, lead);
    },

    async create(auth, data) {
      const rep = auth.role === ROLES.SALES_REPRESENTATIVE;
      if (rep && Object.hasOwn(data, 'assignedTo')) throw badRequest('Sales Representatives cannot assign Leads');
      const assignedTo = rep ? auth.userId : data.assignedTo;
      if (!assignedTo) throw badRequest('assignedTo is required');

      return withWriteTransaction(startSession, async (session) => {
        await coordinateCompanyWrite(CompanyModel, auth, data.companyId, session, companyNotFound);
        await validateContactCompany(ContactModel, data.contactId, data.companyId, session, companyNotFound);
        const assignee = await eligibleAssignee(UserModel, assignedTo, session);
        const payload = {
          title: data.title,
          companyId: data.companyId,
          assignedTo,
          status: data.status,
          createdBy: auth.userId,
          ...(data.contactId != null ? { contactId: data.contactId } : {}),
          ...(data.estimatedValue != null ? { estimatedValue: data.estimatedValue } : {}),
          ...(data.nextFollowUpAt != null ? { nextFollowUpAt: data.nextFollowUpAt } : {}),
        };
        const [lead] = await LeadModel.create([payload], { session });
        const users = new Map([[String(assignee._id), {
          id: String(assignee._id), firstName: assignee.firstName, lastName: assignee.lastName,
        }]]);
        return leadDto(lead, users);
      });
    },

    async update(auth, leadId, data) {
      return withWriteTransaction(startSession, async (session) => {
        const companyIds = await accessibleCompanyIds(CompanyModel, auth, { write: true, session });
        if (!companyIds?.length) throw LEAD_NOT_FOUND();
        const scopedFilter = leadScope(auth, companyIds, leadId);
        const existing = await execute(LeadModel.findOne(scopedFilter), { session });
        if (!existing) throw LEAD_NOT_FOUND();
        await coordinateCompanyWrite(CompanyModel, auth, existing.companyId, session, LEAD_NOT_FOUND);
        await validateContactCompany(ContactModel, data.contactId, existing.companyId, session, LEAD_NOT_FOUND);
        const updated = await LeadModel.findOneAndUpdate(
          { _id: leadId, companyId: existing.companyId, ...(auth.role === ROLES.SALES_REPRESENTATIVE ? { assignedTo: auth.userId } : {}) },
          setOrUnset(data, MUTABLE_FIELDS),
          { new: true, runValidators: true, session },
        );
        if (!updated) throw LEAD_NOT_FOUND();
        return mapLead(UserModel, updated, session);
      });
    },

    async assign(auth, leadId, assignedTo) {
      if (!MANAGERS.has(auth.role)) throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
      return withWriteTransaction(startSession, async (session) => {
        const existing = await execute(LeadModel.findOne({ _id: leadId }), { session });
        if (!existing) throw LEAD_NOT_FOUND();
        await coordinateCompanyWrite(CompanyModel, auth, existing.companyId, session, LEAD_NOT_FOUND);
        await eligibleAssignee(UserModel, assignedTo, session);
        const updated = await LeadModel.findOneAndUpdate(
          { _id: leadId, companyId: existing.companyId },
          { $set: { assignedTo } },
          { new: true, runValidators: true, session },
        );
        if (!updated) throw LEAD_NOT_FOUND();
        return mapLead(UserModel, updated, session);
      });
    },

    async appendNote(auth, leadId, text) {
      return withWriteTransaction(startSession, async (session) => {
        const companyIds = await accessibleCompanyIds(CompanyModel, auth, { write: true, session });
        if (!companyIds?.length) throw LEAD_NOT_FOUND();
        const scoped = leadScope(auth, companyIds, leadId);
        const existing = await execute(LeadModel.findOne(scoped), { session });
        if (!existing) throw LEAD_NOT_FOUND();
        await coordinateCompanyWrite(CompanyModel, auth, existing.companyId, session, LEAD_NOT_FOUND);
        const note = { text, author: auth.userId, createdAt: new Date() };
        const updated = await LeadModel.findOneAndUpdate({
          ...scoped,
          companyId: existing.companyId,
          $expr: { $lt: [{ $size: { $ifNull: ['$notes', []] } }, 100] },
        }, { $push: { notes: note } }, { new: true, session });
        if (!updated) {
          const stillAccessible = await execute(LeadModel.findOne(scoped), { session });
          if (!stillAccessible) throw LEAD_NOT_FOUND();
          if ((stillAccessible.notes || []).length >= 100) throw NOTE_LIMIT();
          throw LEAD_NOT_FOUND();
        }
        const users = await loadUserMap(UserModel, [updated], session);
        return { note: leadDto(updated, users).notes.at(-1) };
      });
    },
  };
}
