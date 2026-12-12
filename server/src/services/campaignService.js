import mongoose from 'mongoose';
import Campaign from '../models/Campaign.js';
import CampaignAccount from '../models/CampaignAccount.js';
import Company from '../models/Company.js';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';

const MANAGERS = new Set([ROLES.ADMIN, ROLES.SALES_MANAGER]);
const WRITERS = new Set([ROLES.ADMIN, ROLES.MARKETING_MANAGER]);
const EMPTY_PAGE = (query) => ({ items: [], pagination: { page: query.page, limit: query.limit, totalItems: 0, totalPages: 0 } });

function notFound() { return new AppError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found'); }
function companyNotFound() { return new AppError(404, 'COMPANY_NOT_FOUND', 'Company not found or unavailable'); }
function forbidden() { return new AppError(403, 'FORBIDDEN', 'Insufficient permissions'); }
function badInput(message) { return new AppError(400, 'INVALID_INPUT', message); }
function execute(query) {
  return query && typeof query.exec === 'function' ? query.exec() : Promise.resolve(query);
}
function idOf(value) { return value == null ? null : String(value._id ?? value.id ?? value); }
function safeCompany(company) {
  return {
    id: idOf(company._id),
    name: company.name,
    website: company.website ?? null,
    industry: company.industry ?? null,
    location: company.location ? {
      ...(company.location.city ? { city: company.location.city } : {}),
      ...(company.location.state ? { state: company.location.state } : {}),
      ...(company.location.country ? { country: company.location.country } : {}),
    } : null,
    companySize: company.companySize ?? null,
    status: company.status,
  };
}
function campaignDto(campaign) {
  return {
    id: idOf(campaign._id),
    name: campaign.name,
    description: campaign.description ?? null,
    targetCriteria: campaign.targetCriteria ?? null,
    startDate: campaign.startDate ?? null,
    endDate: campaign.endDate ?? null,
    status: campaign.status,
    isArchived: campaign.isArchived === true,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
  };
}
function escapeLiteral(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
async function companyScopeIds(auth, CompanyModel) {
  const filter = auth.role === ROLES.SALES_REPRESENTATIVE
    ? { assignedTo: auth.userId, isArchived: false }
    : auth.role === ROLES.MARKETING_MANAGER ? { isArchived: false } : {};
  const rows = await execute(CompanyModel.find(filter).select('_id').lean());
  return (rows || []).map(({ _id }) => _id);
}
function prepareUpdate(data, current) {
  const merged = { ...current, ...data };
  const start = merged.startDate ? new Date(merged.startDate) : null;
  const end = merged.endDate ? new Date(merged.endDate) : null;
  if (start && end && end < start) throw badInput('End date must be on or after start date');
  const $set = {};
  const $unset = {};
  for (const key of ['name', 'description', 'targetCriteria', 'startDate', 'endDate', 'status']) {
    if (!Object.hasOwn(data, key)) continue;
    if (data[key] === null) $unset[key] = 1;
    else $set[key] = data[key];
  }
  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  return update;
}

export function createCampaignService({
  CampaignModel = Campaign,
  CampaignAccountModel = CampaignAccount,
  CompanyModel = Company,
  startSession = () => mongoose.connection.startSession(),
} = {}) {
  async function getCampaign(auth, id, { includeArchived = false } = {}) {
    const archiveFilter = auth.role === ROLES.SALES_REPRESENTATIVE || !includeArchived ? { isArchived: false } : {};
    const campaign = await execute(CampaignModel.findOne({ _id: id, ...archiveFilter }));
    if (!campaign) throw notFound();
    if (auth.role === ROLES.SALES_REPRESENTATIVE) {
      const ids = await companyScopeIds(auth, CompanyModel);
      if (!ids.length || !await execute(CampaignAccountModel.exists({ campaignId: id, companyId: { $in: ids } }))) throw notFound();
    }
    return campaign;
  }

  return Object.freeze({
    async list(auth, query) {
      if (query.includeArchived && auth.role === ROLES.SALES_REPRESENTATIVE) throw forbidden();
      const filter = {
        ...(query.includeArchived !== true ? { isArchived: false } : {}),
        ...(query.status ? { status: query.status } : {}),
      };
      if (query.search) filter.name = new RegExp(escapeLiteral(query.search), 'i');
      if (auth.role === ROLES.SALES_REPRESENTATIVE) {
        const companyIds = await companyScopeIds(auth, CompanyModel);
        if (!companyIds.length) return EMPTY_PAGE(query);
        const campaignIds = await execute(CampaignAccountModel.distinct('campaignId', { companyId: { $in: companyIds } }));
        if (!campaignIds?.length) return EMPTY_PAGE(query);
        filter._id = { $in: campaignIds };
      }
      const skip = (query.page - 1) * query.limit;
      const direction = query.sortOrder === 'asc' ? 1 : -1;
      const sort = { [query.sortBy]: direction, _id: 1 };
      const [totalItems, rows] = await Promise.all([
        CampaignModel.countDocuments(filter),
        CampaignModel.find(filter).sort(sort).skip(skip).limit(query.limit).exec(),
      ]);
      return { items: rows.map(campaignDto), pagination: { page: query.page, limit: query.limit, totalItems, totalPages: Math.ceil(totalItems / query.limit) } };
    },

    async getById(auth, id, { includeArchived = false } = {}) {
      return campaignDto(await getCampaign(auth, id, { includeArchived: includeArchived || auth.role !== ROLES.SALES_REPRESENTATIVE }));
    },

    async create(auth, data) {
      if (!WRITERS.has(auth.role)) throw forbidden();
      const [campaign] = await CampaignModel.create([{ ...data, createdBy: auth.userId, isArchived: false }]);
      return campaignDto(campaign);
    },

    async update(auth, id, data) {
      if (!WRITERS.has(auth.role)) throw forbidden();
      const current = await execute(CampaignModel.findOne({ _id: id, isArchived: false }));
      if (!current) throw notFound();
      const update = prepareUpdate(data, current.toObject ? current.toObject() : current);
      const campaign = await CampaignModel.findOneAndUpdate(
        { _id: id, isArchived: false, __v: current.__v ?? 0 },
        { ...update, $inc: { ...(update.$inc || {}), __v: 1 } },
        { new: true, runValidators: true },
      );
      if (!campaign) throw new AppError(409, 'CAMPAIGN_CONCURRENT_UPDATE', 'Campaign changed while it was being edited. Reload and try again.');
      return campaignDto(campaign);
    },

    async archive(auth, id) {
      if (!WRITERS.has(auth.role)) throw forbidden();
      const campaign = await CampaignModel.findOneAndUpdate({ _id: id }, { $set: { isArchived: true } }, { new: true, runValidators: true });
      if (!campaign) throw notFound();
      return campaignDto(campaign);
    },

    async listCompanies(auth, id, query) {
      await getCampaign(auth, id, { includeArchived: MANAGERS.has(auth.role) || auth.role === ROLES.MARKETING_MANAGER });
      const companyIds = auth.role === ROLES.SALES_REPRESENTATIVE || auth.role === ROLES.MARKETING_MANAGER
        ? await companyScopeIds(auth, CompanyModel)
        : [];
      const membershipFilter = { campaignId: id };
      if (auth.role === ROLES.SALES_REPRESENTATIVE || auth.role === ROLES.MARKETING_MANAGER) {
        membershipFilter.companyId = { $in: companyIds };
      }
      const skip = (query.page - 1) * query.limit;
      const [totalItems, memberships] = await Promise.all([
        CampaignAccountModel.countDocuments(membershipFilter),
        CampaignAccountModel.find(membershipFilter).sort({ addedAt: -1, _id: 1 }).skip(skip).limit(query.limit).exec(),
      ]);
      const companies = await execute(CompanyModel.find({ _id: { $in: memberships.map(({ companyId }) => companyId) } }).lean());
      const byId = new Map((companies || []).map((company) => [idOf(company._id), company]));
      const items = memberships.flatMap((membership) => {
        const company = byId.get(idOf(membership.companyId));
        if (!company) return [];
        if ((auth.role === ROLES.MARKETING_MANAGER || auth.role === ROLES.SALES_REPRESENTATIVE) && company.isArchived) return [];
        if (auth.role === ROLES.SALES_REPRESENTATIVE && idOf(company.assignedTo) !== String(auth.userId)) return [];
        return [{ ...safeCompany(company), associationId: idOf(membership._id), addedAt: membership.addedAt, participationStatus: membership.status ?? null }];
      });
      return { items, pagination: { page: query.page, limit: query.limit, totalItems, totalPages: Math.ceil(totalItems / query.limit) } };
    },

    async addCompany(auth, id, companyId) {
      if (!WRITERS.has(auth.role)) throw forbidden();
      const session = await startSession();
      try {
        let membership;
        let companySnapshot;
        await session.withTransaction(async () => {
          const campaign = await execute(CampaignModel.findOne({ _id: id, isArchived: false }).session(session));
          if (!campaign) throw notFound();
          const company = await execute(CompanyModel.findOne({ _id: companyId, isArchived: false }).session(session));
          if (!company) throw companyNotFound();
          companySnapshot = company;
          const campaignGuard = await CampaignModel.updateOne({ _id: id, isArchived: false }, { $inc: { __v: 1 } }, { session });
          const companyGuard = await CompanyModel.updateOne({ _id: companyId, isArchived: false }, { $inc: { __v: 1 } }, { session });
          if (!campaignGuard.matchedCount) throw notFound();
          if (!companyGuard.matchedCount) throw companyNotFound();
          [membership] = await CampaignAccountModel.create([{ campaignId: id, companyId }], { session });
        });
        return { ...safeCompany(companySnapshot), associationId: idOf(membership._id), addedAt: membership.addedAt, participationStatus: membership.status ?? null };
      } catch (error) {
        if (error?.code === 11000) throw new AppError(409, 'CAMPAIGN_COMPANY_ALREADY_ASSOCIATED', 'Company is already associated with this campaign');
        throw error;
      } finally {
        await session.endSession();
      }
    },

    async removeCompany(auth, id, companyId) {
      if (!WRITERS.has(auth.role)) throw forbidden();
      const campaign = await execute(CampaignModel.findOne({ _id: id, isArchived: false }));
      if (!campaign) throw notFound();
      if (auth.role === ROLES.MARKETING_MANAGER && !await execute(CompanyModel.exists({ _id: companyId, isArchived: false }))) {
        throw companyNotFound();
      }
      const result = await CampaignAccountModel.deleteOne({ campaignId: id, companyId });
      if (!result.deletedCount) throw companyNotFound();
      return { removed: true };
    },
  });
}

export { safeCompany as campaignCompanyDto };
