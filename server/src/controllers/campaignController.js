import { createCampaignService } from '../services/campaignService.js';

export function createCampaignController({ campaignService = createCampaignService() } = {}) {
  return {
    async list(req, res) {
      return res.status(200).json({ success: true, data: await campaignService.list(req.auth, req.validated.query) });
    },
    async create(req, res) {
      return res.status(201).json({ success: true, data: { campaign: await campaignService.create(req.auth, req.validated.body) } });
    },
    async getById(req, res) {
      const campaign = await campaignService.getById(req.auth, req.validated.params.campaignId);
      return res.status(200).json({ success: true, data: { campaign } });
    },
    async update(req, res) {
      const campaign = await campaignService.update(req.auth, req.validated.params.campaignId, req.validated.body);
      return res.status(200).json({ success: true, data: { campaign } });
    },
    async archive(req, res) {
      const campaign = await campaignService.archive(req.auth, req.validated.params.campaignId);
      return res.status(200).json({ success: true, data: { campaign } });
    },
    async listCompanies(req, res) {
      const result = await campaignService.listCompanies(req.auth, req.validated.params.campaignId, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async addCompany(req, res) {
      const company = await campaignService.addCompany(req.auth, req.validated.params.campaignId, req.validated.body.companyId);
      return res.status(201).json({ success: true, data: { company } });
    },
    async removeCompany(req, res) {
      const result = await campaignService.removeCompany(req.auth, req.validated.params.campaignId, req.validated.params.companyId);
      return res.status(200).json({ success: true, data: result });
    },
  };
}
