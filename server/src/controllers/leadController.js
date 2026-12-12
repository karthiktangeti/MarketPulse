import { createLeadService } from '../services/leadService.js';

export function createLeadController({ leadService = createLeadService() } = {}) {
  return {
    async list(req, res) {
      const result = await leadService.list(req.auth, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async create(req, res) {
      const lead = await leadService.create(req.auth, req.validated.body);
      return res.status(201).json({ success: true, data: { lead } });
    },
    async getById(req, res) {
      const lead = await leadService.getById(req.auth, req.validated.params.leadId);
      return res.status(200).json({ success: true, data: { lead } });
    },
    async update(req, res) {
      const lead = await leadService.update(req.auth, req.validated.params.leadId, req.validated.body);
      return res.status(200).json({ success: true, data: { lead } });
    },
    async assign(req, res) {
      const lead = await leadService.assign(req.auth, req.validated.params.leadId, req.validated.body.assignedTo);
      return res.status(200).json({ success: true, data: { lead } });
    },
    async appendNote(req, res) {
      const result = await leadService.appendNote(req.auth, req.validated.params.leadId, req.validated.body.text);
      return res.status(201).json({ success: true, data: result });
    },
  };
}
