import { createCompanyService } from '../services/companyService.js';

export function createCompanyController({ companyService = createCompanyService() } = {}) {
  return {
    async list(req, res) {
      const result = await companyService.list(req.auth, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async create(req, res) {
      const company = await companyService.create(req.auth, req.validated.body);
      return res.status(201).json({ success: true, data: { company } });
    },
    async getById(req, res) {
      const company = await companyService.getById(req.auth, req.validated.params.companyId);
      return res.status(200).json({ success: true, data: { company } });
    },
    async update(req, res) {
      const company = await companyService.update(
        req.auth,
        req.validated.params.companyId,
        req.validated.body,
      );
      return res.status(200).json({ success: true, data: { company } });
    },
    async assign(req, res) {
      const company = await companyService.assign(
        req.auth,
        req.validated.params.companyId,
        req.validated.body.assignedTo,
      );
      return res.status(200).json({ success: true, data: { company } });
    },
    async archive(req, res) {
      const company = await companyService.archive(req.auth, req.validated.params.companyId);
      return res.status(200).json({ success: true, data: { company } });
    },
  };
}
