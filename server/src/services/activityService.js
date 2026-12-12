import mongoose from 'mongoose';
import Activity from '../models/Activity.js';
import Company from '../models/Company.js';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';

const ACTIVITY_NOT_FOUND = () => new AppError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found');
const RESTRICTED_ROLES = new Set([ROLES.SALES_REPRESENTATIVE, ROLES.MARKETING_MANAGER]);

function activityFilter(query) {
  const filter = {};
  if (query.eventType) filter.eventType = query.eventType;
  if (query.companyId) filter.companyId = query.companyId;
  if (query.from || query.to) {
    filter.occurredAt = {};
    if (query.from) filter.occurredAt.$gte = query.from;
    if (query.to) filter.occurredAt.$lte = query.to;
  }
  return filter;
}

function companyScopeStages(auth, companyCollection) {
  if (!RESTRICTED_ROLES.has(auth.role)) return [];

  const companyMatch = {
    $expr: { $eq: ['$_id', '$$activityCompanyId'] },
    isArchived: false,
  };
  if (auth.role === ROLES.SALES_REPRESENTATIVE) companyMatch.assignedTo = new mongoose.Types.ObjectId(auth.userId);

  return [
    {
      $lookup: {
        from: companyCollection,
        let: { activityCompanyId: '$companyId' },
        pipeline: [
          { $match: companyMatch },
          { $project: { _id: 1 } },
        ],
        as: '_authorizedCompany',
      },
    },
    { $match: { '_authorizedCompany.0': { $exists: true } } },
  ];
}

function safeActivityDto(activity) {
  return {
    id: String(activity._id),
    companyId: activity.companyId == null ? null : String(activity.companyId),
    eventType: activity.eventType,
    page: activity.page ?? null,
    occurredAt: activity.occurredAt,
  };
}

function pipelineFor(auth, initialMatch, { page, limit, sortOrder } = {}) {
  const stages = [{ $match: initialMatch }, ...companyScopeStages(auth, Company.collection.name)];
  if (page === undefined) return [...stages, { $limit: 1 }];
  const direction = sortOrder === 'asc' ? 1 : -1;
  stages.push({
    $facet: {
      items: [
        { $sort: { occurredAt: direction, _id: direction } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
      ],
      total: [{ $count: 'count' }],
    },
  });
  return stages;
}

export function createActivityService({ ActivityModel = Activity, CompanyModel = Company } = {}) {
  return {
    async list(auth, query) {
      const pipeline = pipelineFor(auth, activityFilter(query), query);
      // Use the injected model's actual collection name for isolated tests and alternate connections.
      const lookup = pipeline.find((stage) => stage.$lookup)?.$lookup;
      if (lookup) lookup.from = CompanyModel.collection.name;
      const [result = { items: [], total: [] }] = await ActivityModel.aggregate(pipeline).exec();
      const totalItems = result.total[0]?.count ?? 0;
      return {
        items: result.items.map(safeActivityDto),
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages: Math.ceil(totalItems / query.limit),
        },
      };
    },

    async getById(auth, activityId) {
      const pipeline = pipelineFor(auth, { _id: activityId });
      const lookup = pipeline.find((stage) => stage.$lookup)?.$lookup;
      if (lookup) lookup.from = CompanyModel.collection.name;
      const [activity] = await ActivityModel.aggregate(pipeline).exec();
      if (!activity) throw ACTIVITY_NOT_FOUND();
      return safeActivityDto(activity);
    },
  };
}
