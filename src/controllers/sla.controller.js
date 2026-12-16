import { slaService } from "../services/sla.service.js";
import { auditContext } from "../utils/audit-context.js";

export const slaController = {
  async listPolicies(req, res, next) {
    try {
      const data = await slaService.listPolicies();

      return res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async updatePolicy(req, res, next) {
    try {
      const data = await slaService.updatePolicy(
        req.params.priority,
        req.body,
        auditContext(req)
      );

      return res.status(200).json({
        success: true,
        message: "SLA policy updated successfully",
        data
      });
    } catch (error) {
      next(error);
    }
  }
};
