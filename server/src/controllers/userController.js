import { createUserService } from '../services/userService.js';

export function createUserController({ userService = createUserService(), logoutSession = async () => {} } = {}) {
  return {
    async listUsers(req, res) {
      const result = await userService.listUsers(req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async createUser(req, res) {
      const user = await userService.createUser(req.validated.body);
      return res.status(201).json({ success: true, data: { user } });
    },
    async getUser(req, res) {
      const user = await userService.getUser(req.validated.params.userId);
      return res.status(200).json({ success: true, data: { user } });
    },
    async updateUser(req, res) {
      const user = await userService.updateUser(req.validated.params.userId, req.validated.body);
      return res.status(200).json({ success: true, data: { user } });
    },
    async changeRole(req, res) {
      const user = await userService.changeRole(req.auth.userId, req.validated.params.userId, req.validated.body.role);
      await logoutSession(req.validated.params.userId);
      return res.status(200).json({ success: true, data: { user } });
    },
    async deactivateUser(req, res) {
      const user = await userService.setUserActive(req.auth.userId, req.validated.params.userId, false);
      await logoutSession(req.validated.params.userId);
      return res.status(200).json({ success: true, data: { user } });
    },
    async reactivateUser(req, res) {
      const user = await userService.setUserActive(req.auth.userId, req.validated.params.userId, true);
      await logoutSession(req.validated.params.userId);
      return res.status(200).json({ success: true, data: { user } });
    },
    async resetPassword(req, res) {
      const user = await userService.resetPassword(req.validated.params.userId, req.validated.body.temporaryPassword);
      await logoutSession(req.validated.params.userId);
      return res.status(200).json({ success: true, data: { user, passwordReset: true } });
    },
    async listEligibleSalesRepresentatives(req, res) {
      const result = await userService.listEligibleSalesRepresentatives(req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
  };
}
