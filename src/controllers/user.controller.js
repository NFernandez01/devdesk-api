import { userService } from "../services/user.service.js";

export const userController = {
  async getUsers(req, res, next) {
    try {
      const users = await userService.listUsers();

      res.status(200).json({
        success: true,
        data: users
      });
    } catch (error) {
      next(error);
    }
  },

  async createUser(req, res, next) {
    try {
      const user = await userService.createUser(req.body);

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
        req.user.id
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
        req.user.id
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
