import { auditService } from "../services/audit.service.js";

export const auditController = {
  async list(req, res, next) {
    try {
      const result = await auditService.listAuditLogs(req.query);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  }
};
