import mongoose from 'mongoose';
import Activity from '../models/Activity.js';
import Campaign from '../models/Campaign.js';
import CampaignAccount from '../models/CampaignAccount.js';
import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import Lead from '../models/Lead.js';
import Task from '../models/Task.js';
import { ROLES } from '../utils/roles.js';

const MARKETING = ROLES.MARKETING_MANAGER;
const REP = ROLES.SALES_REPRESENTATIVE;

function executeAggregate(Model, pipeline) {
  return Model.aggregate(pipeline).exec();
}
function countResult(rows) { return rows?.[0]?.count ?? 0; }
function groupMap(rows, key = '_id') {
  return Object.fromEntries((rows || []).map((row) => [row[key], row.count]));
}
function companyMatch(auth) {
  const match = { isArchived: false };
  if (auth.role === REP) match.assignedTo = new mongoose.Types.ObjectId(auth.userId);
  return match;
}
function relationshipLookup(companyCollection) {
  return [{
    $lookup: {
      from: companyCollection,
      let: { companyId: '$companyId' },
      pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$companyId'] }, isArchived: false } }, { $project: { _id: 1 } }],
      as: '_dashboardCompany',
    },
  }, { $match: { '_dashboardCompany.0': { $exists: true } } }];
}

export function createAnalyticsService({
  CompanyModel = Company,
  ContactModel = Contact,
  LeadModel = Lead,
  ActivityModel = Activity,
  CampaignModel = Campaign,
  CampaignAccountModel = CampaignAccount,
  TaskModel = Task,
  clock = () => Date.now(),
} = {}) {
  return Object.freeze({
    async dashboard(auth, { days = 30 } = {}) {
      const now = new Date(clock());
      const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      const scope = companyMatch(auth);
      const companyCollection = CompanyModel.collection.name;
      const scopedRelationship = () => relationshipLookup(companyCollection).map((stage) => {
        if (!stage.$lookup) return stage;
        const lookup = structuredClone(stage);
        if (auth.role === REP) {
          lookup.$lookup.pipeline[0].$match.assignedTo = new mongoose.Types.ObjectId(auth.userId);
        }
        return lookup;
      });

      const companyPipeline = [
        { $match: scope },
        { $group: { _id: '$intentClassification', count: { $sum: 1 } } },
      ];
      const companyCountPipeline = [{ $match: scope }, { $count: 'count' }];
      const basePromises = [
        executeAggregate(CompanyModel, companyCountPipeline),
        executeAggregate(CompanyModel, companyPipeline),
        executeAggregate(ActivityModel, [
          { $match: { occurredAt: { $gte: from, $lte: now }, ...(auth.role === MARKETING || auth.role === REP ? { companyId: { $exists: true } } : {}) } },
          ...(auth.role === MARKETING || auth.role === REP ? scopedRelationship() : []),
          { $group: { _id: '$eventType', count: { $sum: 1 } } },
        ]),
        executeAggregate(CampaignModel, auth.role === REP ? [
          { $match: { isArchived: false } },
          { $lookup: { from: CampaignAccountModel.collection.name, let: { campaignId: '$_id' }, pipeline: [
            { $match: { $expr: { $eq: ['$campaignId', '$$campaignId'] } } },
          ], as: '_memberships' } },
          { $unwind: '$_memberships' },
          { $lookup: { from: companyCollection, let: { companyId: '$_memberships.companyId' }, pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$companyId'] }, ...scope } }, { $project: { _id: 1 } },
          ], as: '_authorizedCompany' } },
          { $match: { '_authorizedCompany.0': { $exists: true } } },
          { $group: { _id: '$_id', status: { $first: '$status' } } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ] : [
          { $match: { isArchived: false } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        executeAggregate(ActivityModel, [
          { $match: { occurredAt: { $gte: from, $lte: now }, ...(auth.role === MARKETING || auth.role === REP ? { companyId: { $exists: true } } : {}) } },
          ...(auth.role === MARKETING || auth.role === REP ? scopedRelationship() : []),
          { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$occurredAt', timezone: 'UTC' } }, count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ]),
        executeAggregate(ActivityModel, [
          { $match: { occurredAt: { $gte: from, $lte: now }, ...(auth.role === MARKETING || auth.role === REP ? { companyId: { $exists: true } } : {}) } },
          ...(auth.role === MARKETING || auth.role === REP ? scopedRelationship() : []),
          { $sort: { occurredAt: -1, _id: -1 } }, { $limit: 10 },
          { $lookup: { from: companyCollection, localField: 'companyId', foreignField: '_id', as: '_company' } },
          { $project: { _id: 0, eventType: 1, page: 1, occurredAt: 1, companyName: { $ifNull: [{ $arrayElemAt: ['$_company.name', 0] }, null] } } },
        ]),
      ];

      if (auth.role !== MARKETING) {
        const contactPipeline = auth.role === REP
          ? [...scopedRelationship(), { $count: 'count' }]
          : [{ $count: 'count' }];
        const leadPipeline = auth.role === REP
          ? [{ $match: { assignedTo: new mongoose.Types.ObjectId(auth.userId) } }, ...scopedRelationship(), { $group: { _id: '$status', count: { $sum: 1 } } }]
          : [{ $group: { _id: '$status', count: { $sum: 1 } } }];
        basePromises.push(
          executeAggregate(ContactModel, contactPipeline),
          executeAggregate(LeadModel, leadPipeline),
        );
      }

      let taskPipeline = null;
      if (auth.role !== MARKETING) {
        if (auth.role === REP) {
          taskPipeline = [
            { $match: { assignedTo: new mongoose.Types.ObjectId(auth.userId) } },
            { $lookup: { from: LeadModel.collection.name, localField: 'leadId', foreignField: '_id', as: '_lead' } },
            { $lookup: { from: companyCollection, let: { taskCompanyId: '$companyId', leadCompanyId: { $arrayElemAt: ['$_lead.companyId', 0] } }, pipeline: [
              { $match: { $expr: { $or: [{ $eq: ['$_id', '$$taskCompanyId'] }, { $eq: ['$_id', '$$leadCompanyId'] }] }, ...scope } },
              { $project: { _id: 1 } },
            ], as: '_authorizedCompany' } },
            { $match: { '_authorizedCompany.0': { $exists: true } } },
          ];
        }
        taskPipeline ??= [];
        taskPipeline.push({ $group: { _id: { $cond: [{ $and: [{ $ne: ['$status', 'Completed'] }, { $lt: ['$dueDate', now] }] }, 'Overdue', '$status'] }, count: { $sum: 1 } } });
        basePromises.push(executeAggregate(TaskModel, taskPipeline));
      }

      const results = await Promise.all(basePromises);
      const [companies, intentGroups, activityGroups, campaignGroups, trendGroups, recentActivity] = results;
      let contactResult = null;
      let leadGroups = null;
      let taskGroups = null;
      if (auth.role !== MARKETING) {
        contactResult = results[6];
        leadGroups = results[7];
        taskGroups = results[8];
      }
      const trendMap = groupMap(trendGroups);
      const activityTrends = [];
      for (let offset = days - 1; offset >= 0; offset -= 1) {
        const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset));
        const key = date.toISOString().slice(0, 10);
        activityTrends.push({ date: key, count: trendMap[key] ?? 0 });
      }
      const response = {
        period: { days, from, to: now },
        totals: {
          companies: countResult(companies),
          campaigns: Object.values(groupMap(campaignGroups)).reduce((sum, count) => sum + count, 0),
        },
        companiesByIntent: { Low: 0, Medium: 0, High: 0, ...groupMap(intentGroups) },
        campaignsByStatus: { Draft: 0, Active: 0, Completed: 0, ...groupMap(campaignGroups) },
        activityByEventType: groupMap(activityGroups),
        recentActivity,
        activityTrends,
      };
      if (auth.role !== MARKETING) {
        response.totals.contacts = countResult(contactResult);
        response.totals.leads = (leadGroups || []).reduce((sum, row) => sum + row.count, 0);
        response.leadsByStage = { New: 0, Contacted: 0, Qualified: 0, Proposal: 0, Negotiation: 0, Converted: 0, Lost: 0, ...groupMap(leadGroups) };
        response.tasksByStatus = { Pending: 0, 'In Progress': 0, Completed: 0, Overdue: 0, ...groupMap(taskGroups) };
      }
      return response;
    },
  });
}
