import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import mongoose from 'mongoose';
import { ROLES } from '../utils/roles.js';
import { AppError, companyNotFound } from '../utils/appError.js';

const MANAGER_ROLES = new Set([ROLES.ADMIN, ROLES.SALES_MANAGER]);
const WRITABLE_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'designation'];
const CONTACT_NOT_FOUND = () => new AppError(404, 'CONTACT_NOT_FOUND', 'Contact not found');

function execute(query, projection, session) {
  let result = query;
  if (projection && typeof result.select === 'function') result = result.select(projection);
  if (session && typeof result.session === 'function') result = result.session(session);
  if (result && typeof result.lean === 'function') result = result.lean();
  return result && typeof result.exec === 'function' ? result.exec() : Promise.resolve(result);
}

function isManager(role) {
  return MANAGER_ROLES.has(role);
}

function companyScope(auth, { write = false, companyId } = {}) {
  const filter = {};
  if (companyId) filter._id = companyId;

  if (auth.role === ROLES.SALES_REPRESENTATIVE) {
    filter.assignedTo = auth.userId;
    filter.isArchived = false;
  } else if (auth.role === ROLES.MARKETING_MANAGER) {
    filter.isArchived = false;
  } else if (isManager(auth.role) && write) {
    filter.isArchived = false;
  }

  return filter;
}

async function scopedCompanyIds(CompanyModel, auth, options, session) {
  return execute(CompanyModel.distinct('_id', companyScope(auth, options)), undefined, session);
}

function contactFilter(companyIds, query) {
  const filter = { companyId: { $in: companyIds } };
  if (query.search) {
    const literal = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(literal, 'i');
    filter.$or = [
      { firstName: expression },
      { lastName: expression },
      { email: expression },
      { phone: expression },
    ];
  }
  return filter;
}

function sortForQuery(query) {
  return { [query.sortBy]: query.sortOrder === 'asc' ? 1 : -1, _id: 1 };
}

function optionalFields(row, fields) {
  const result = {};
  for (const field of fields) {
    if (row[field] !== undefined && row[field] !== null) result[field] = row[field];
  }
  return result;
}

function toContactDto(contact, role) {
  const base = {
    id: String(contact._id),
    firstName: contact.firstName,
    lastName: contact.lastName,
    ...optionalFields(contact, ['email', 'designation']),
    companyId: String(contact.companyId),
  };

  if (role === ROLES.MARKETING_MANAGER) return base;

  return {
    ...base,
    ...optionalFields(contact, ['phone']),
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  };
}

function buildPatch(data) {
  const $set = {};
  const $unset = {};
  for (const field of WRITABLE_FIELDS) {
    if (!Object.hasOwn(data, field) || data[field] === undefined) continue;
    if (data[field] === null) $unset[field] = 1;
    else $set[field] = data[field];
  }

  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  if (!Object.keys(update).length) throw new AppError(400, 'INVALID_INPUT', 'No editable fields were provided');
  return update;
}

async function withWriteTransaction(startSession, work) {
  const session = await startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function coordinateCompanyWrite(CompanyModel, auth, companyId, session, missingError) {
  const filter = companyScope(auth, { write: true, companyId });
  const company = await execute(CompanyModel.findOne(filter), '_id', session);
  if (!company) throw missingError();

  // This write deliberately targets the authorized Company document. It makes
  // concurrent archive/reassignment writes contend with this transaction.
  const result = await CompanyModel.updateOne(filter, { $inc: { __v: 1 } }, { session });
  if (result.matchedCount === 0) throw missingError();
  return company;
}

export function createContactService({
  ContactModel = Contact,
  CompanyModel = Company,
  startSession = () => mongoose.connection.startSession(),
} = {}) {
  return {
    async list(auth, query) {
      const companyIds = await scopedCompanyIds(CompanyModel, auth, { companyId: query.companyId });
      if (!companyIds?.length) {
        return {
          items: [],
          pagination: {
            page: query.page,
            limit: query.limit,
            totalItems: 0,
            totalPages: 0,
          },
        };
      }

      const filter = contactFilter(companyIds, query);
      const skip = (query.page - 1) * query.limit;
      const [totalItems, rows] = await Promise.all([
        ContactModel.countDocuments(filter),
        ContactModel.find(filter).sort(sortForQuery(query)).skip(skip).limit(query.limit).exec(),
      ]);

      return {
        items: rows.map((row) => toContactDto(row, auth.role)),
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages: Math.ceil(totalItems / query.limit),
        },
      };
    },

    async getById(auth, id) {
      const companyIds = await scopedCompanyIds(CompanyModel, auth);
      if (!companyIds?.length) throw CONTACT_NOT_FOUND();
      const contact = await execute(ContactModel.findOne({ _id: id, companyId: { $in: companyIds } }));
      if (!contact) throw CONTACT_NOT_FOUND();
      return toContactDto(contact, auth.role);
    },

    async create(auth, data) {
      if (auth.role === ROLES.MARKETING_MANAGER) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
      }

      return withWriteTransaction(startSession, async (session) => {
        const company = await coordinateCompanyWrite(
          CompanyModel, auth, data.companyId, session, companyNotFound,
        );

        const contactData = {
          firstName: data.firstName,
          lastName: data.lastName,
          companyId: company._id,
          createdBy: auth.userId,
        };
        for (const field of ['email', 'phone', 'designation']) {
          const value = data[field];
          if (value !== undefined && value !== null && value !== '') contactData[field] = value;
        }

        const [contact] = await ContactModel.create([contactData], { session });
        return toContactDto(contact, auth.role);
      });
    },

    async update(auth, id, data) {
      if (auth.role === ROLES.MARKETING_MANAGER) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
      }

      return withWriteTransaction(startSession, async (session) => {
        const companyIds = await scopedCompanyIds(
          CompanyModel, auth, { write: true }, session,
        );
        if (!companyIds?.length) throw CONTACT_NOT_FOUND();

        const existing = await execute(
          ContactModel.findOne({ _id: id, companyId: { $in: companyIds } }),
          undefined,
          session,
        );
        if (!existing) throw CONTACT_NOT_FOUND();

        await coordinateCompanyWrite(
          CompanyModel, auth, existing.companyId, session, CONTACT_NOT_FOUND,
        );
        const contact = await ContactModel.findOneAndUpdate(
          { _id: id, companyId: existing.companyId },
          buildPatch(data),
          { new: true, runValidators: true, session },
        );
        if (!contact) throw CONTACT_NOT_FOUND();
        return toContactDto(contact, auth.role);
      });
    },
  };
}
