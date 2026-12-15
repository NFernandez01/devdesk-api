import { userService } from "../services/user.service.js";
import { auditContext } from "../utils/audit-context.js";

export const userController = {
  async getUsers(req, res, next) {
    try {
      const result = await userService.listUsers(req.query);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
        summary: result.summary
      });
    } catch (error) {
      next(error);
    }
  },

  async createUser(req, res, next) {
    try {
      const user = await userService.createUser(req.body, auditContext(req));

      res.status(201).json({
        success: true,
        data: user
      });
    } catch (error) {
      next(error);
    }
  },

  async updateUserRole(req, res, next) {
    try {
      const user = await userService.updateUserRole(
        req.params.id,
        req.body.role,
        req.user.id,
        auditContext(req)
      );

      res.status(200).json({
        success: true,
        data: user
      });
    } catch (error) {
      next(error);
    }
  },

  async updateUserStatus(req, res, next) {
    try {
      const user = await userService.updateUserStatus(
        req.params.id,
        req.body.is_active,
        req.user.id,
        auditContext(req)
      );

      res.status(200).json({
        success: true,
        data: user
      });
    } catch (error) {
      next(error);
    }
  }
};
