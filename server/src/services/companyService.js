import Company from '../models/Company.js';
import User from '../models/User.js';
import { ROLES } from '../utils/roles.js';
import { badRequest, companyNotFound, forbidden } from '../utils/appError.js';

const MANAGERS = new Set([ROLES.ADMIN, ROLES.SALES_MANAGER]);
const EDITORS = new Set([...MANAGERS, ROLES.SALES_REPRESENTATIVE]);
const COMPANY_FIELDS = [
  'name', 'website', 'industry', 'location', 'employeeCount', 'annualRevenue', 'companySize', 'status',
];

function execute(query, projection) {
  let result = query;
  if (projection && typeof result.select === 'function') result = result.select(projection);
  if (result && typeof result.lean === 'function') result = result.lean();
  return result && typeof result.exec === 'function' ? result.exec() : Promise.resolve(result);
}

function isManager(role) {
  return MANAGERS.has(role);
}

function cleanCreateFields(input) {
  const fields = {};
  for (const key of COMPANY_FIELDS) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (key === 'location') {
      const location = Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== ''));
      if (Object.keys(location).length) fields.location = location;
    } else {
      fields[key] = value;
    }
  }
  return fields;
}

function companyFilterForRole(auth, { id, isArchived = false } = {}) {
  const filter = { isArchived };
  if (id) filter._id = id;
  if (auth.role === ROLES.SALES_REPRESENTATIVE) filter.assignedTo = auth.userId;
  return filter;
}

function buildListFilter(auth, query) {
  if (!isManager(auth.role) && query.isArchived) {
    throw forbidden('Archived companies are not available to this role');
  }
  if (!isManager(auth.role) && query.assignedTo !== undefined) {
    throw forbidden('Company ownership filters are not available to this role');
  }

  const filter = companyFilterForRole(auth, { isArchived: query.isArchived });
  if (query.status) filter.status = query.status;
  if (query.industry) filter.industry = query.industry;
  if (query.companySize) filter.companySize = query.companySize;
  if (query.assignedTo === 'unassigned') filter.assignedTo = null;
  else if (query.assignedTo) filter.assignedTo = query.assignedTo;
  if (query.search) {
    const literal = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(literal, 'i');
    filter.$or = [{ name: expression }, { website: expression }];
  }
  return filter;
}

function locationDto(location) {
  if (!location) return undefined;
  const result = {};
  for (const field of ['city', 'state', 'country']) {
    if (location[field] !== undefined && location[field] !== null) result[field] = location[field];
  }
  return Object.keys(result).length ? result : undefined;
}

function idOf(value) {
  if (value === null || value === undefined) return null;
  return String(value._id ?? value.id ?? value);
}

async function safeAssigneeMap(rows, UserModel) {
  const ids = [...new Set(rows.map((row) => idOf(row.assignedTo)).filter(Boolean))];
  if (!ids.length) return new Map();
  const users = await execute(UserModel.find({ _id: { $in: ids } }), '_id firstName lastName');
  return new Map((users || []).map((user) => [String(user._id), {
    id: String(user._id), firstName: user.firstName, lastName: user.lastName,
  }]));
}

function toCompanyDto(company, role, assignees = new Map()) {
  const base = {
    id: String(company._id),
    name: company.name ?? null,
    website: company.website ?? null,
    industry: company.industry ?? null,
    location: locationDto(company.location) ?? null,
    companySize: company.companySize ?? null,
    status: company.status,
  };

  if (role === ROLES.MARKETING_MANAGER) return base;

  const operational = {
    ...base,
    employeeCount: company.employeeCount,
    annualRevenue: company.annualRevenue,
    intentScore: company.intentScore,
    intentClassification: company.intentClassification,
    assignedTo: assignees.get(idOf(company.assignedTo)) || null,
    createdAt: company.createdAt,
    updatedAt: company.updatedAt,
  };
  if (isManager(role)) {
    operational.createdBy = idOf(company.createdBy);
    operational.isArchived = company.isArchived;
  }
  return operational;
}

function sortForQuery(query) {
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  return { [query.sortBy]: direction, _id: 1 };
}

async function findActiveRepresentative(UserModel, userId) {
  const user = await execute(UserModel.findById(userId), '_id firstName lastName role isActive');
  if (!user || !user.isActive || user.role !== ROLES.SALES_REPRESENTATIVE) {
    throw badRequest('assignedTo must identify an active Sales Representative');
  }
  return user;
}

function buildPatch(data) {
  const $set = {};
  const $unset = {};
  for (const field of COMPANY_FIELDS) {
    if (!Object.hasOwn(data, field) || data[field] === undefined) continue;
    const value = data[field];
    if (field === 'location') {
      if (value === null) {
        $unset.location = 1;
      } else {
        for (const [part, partValue] of Object.entries(value)) {
          const path = `location.${part}`;
          if (partValue === null || partValue === undefined) $unset[path] = 1;
          else $set[path] = partValue;
        }
      }
    } else if (value === null) {
      $unset[field] = 1;
    } else {
      $set[field] = value;
    }
  }
  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  if (!Object.keys(update).length) throw badRequest('No editable fields were provided');
  return update;
}

export function createCompanyService({ CompanyModel = Company, UserModel = User } = {}) {
  return {
    async list(auth, query) {
      const filter = buildListFilter(auth, query);
      const sort = sortForQuery(query);
      const skip = (query.page - 1) * query.limit;
      const [totalItems, rows] = await Promise.all([
        CompanyModel.countDocuments(filter),
        CompanyModel.find(filter).sort(sort).skip(skip).limit(query.limit).exec(),
      ]);
      const assignees = auth.role === ROLES.MARKETING_MANAGER ? new Map() : await safeAssigneeMap(rows, UserModel);
      return {
        items: rows.map((row) => toCompanyDto(row, auth.role, assignees)),
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages: Math.ceil(totalItems / query.limit),
        },
      };
    },

    async getById(auth, id) {
      const filter = auth.role === ROLES.SALES_REPRESENTATIVE || auth.role === ROLES.MARKETING_MANAGER
        ? companyFilterForRole(auth, { id, isArchived: false })
        : { _id: id };
      const company = await execute(CompanyModel.findOne(filter));
      if (!company) throw companyNotFound();
      const assignees = auth.role === ROLES.MARKETING_MANAGER ? new Map() : await safeAssigneeMap([company], UserModel);
      return toCompanyDto(company, auth.role, assignees);
    },

    async create(auth, data) {
      if (!EDITORS.has(auth.role)) throw forbidden();
      const fields = cleanCreateFields(data);
      let assignedTo;
      if (auth.role === ROLES.SALES_REPRESENTATIVE) {
        if (Object.hasOwn(data, 'assignedTo')) throw badRequest('Sales Representatives cannot provide assignedTo');
        assignedTo = auth.userId;
      } else if (data.assignedTo) {
        await findActiveRepresentative(UserModel, data.assignedTo);
        assignedTo = data.assignedTo;
      }
      const company = await CompanyModel.create({
        ...fields,
        ...(assignedTo ? { assignedTo } : {}),
        createdBy: auth.userId,
      });
      const assignees = auth.role === ROLES.MARKETING_MANAGER ? new Map() : await safeAssigneeMap([company], UserModel);
      return toCompanyDto(company, auth.role, assignees);
    },

    async update(auth, id, data) {
      if (!EDITORS.has(auth.role)) throw forbidden();
      const filter = companyFilterForRole(auth, { id, isArchived: false });
      const company = await CompanyModel.findOneAndUpdate(filter, buildPatch(data), {
        new: true,
        runValidators: true,
      });
      if (!company) throw companyNotFound();
      const assignees = await safeAssigneeMap([company], UserModel);
      return toCompanyDto(company, auth.role, assignees);
    },

    async assign(auth, id, assignedTo) {
      if (!isManager(auth.role)) throw forbidden();
      const existing = await execute(CompanyModel.findOne({ _id: id, isArchived: false }));
      if (!existing) throw companyNotFound();
      if (assignedTo !== null) await findActiveRepresentative(UserModel, assignedTo);
      const update = assignedTo === null ? { $unset: { assignedTo: 1 } } : { $set: { assignedTo } };
      const company = await CompanyModel.findOneAndUpdate(
        { _id: id, isArchived: false },
        update,
        { new: true, runValidators: true },
      );
      if (!company) throw companyNotFound();
      const assignees = await safeAssigneeMap([company], UserModel);
      return toCompanyDto(company, auth.role, assignees);
    },

    async archive(auth, id) {
      if (!isManager(auth.role)) throw forbidden();
      const company = await CompanyModel.findOneAndUpdate(
        { _id: id },
        { $set: { isArchived: true } },
        { new: true, runValidators: true },
      );
      if (!company) throw companyNotFound();
      const assignees = await safeAssigneeMap([company], UserModel);
      return toCompanyDto(company, auth.role, assignees);
    },
  };
}
