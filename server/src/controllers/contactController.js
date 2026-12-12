import { createContactService } from '../services/contactService.js';

export function createContactController({ contactService = createContactService() } = {}) {
  return {
    async list(req, res) {
      const result = await contactService.list(req.auth, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async create(req, res) {
      const contact = await contactService.create(req.auth, req.validated.body);
      return res.status(201).json({ success: true, data: { contact } });
    },
    async getById(req, res) {
      const contact = await contactService.getById(req.auth, req.validated.params.contactId);
      return res.status(200).json({ success: true, data: { contact } });
    },
    async update(req, res) {
      const contact = await contactService.update(
        req.auth,
        req.validated.params.contactId,
        req.validated.body,
      );
      return res.status(200).json({ success: true, data: { contact } });
    },
  };
}
