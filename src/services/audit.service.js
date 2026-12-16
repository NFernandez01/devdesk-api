import { AUDIT_ACTIONS, auditLogRepository } from "../repositories/audit-log.repository.js";
import { AppError } from "../utils/app-error.js";
import {
  buildPagination,
  parseDateTime,
  parseId,
  parseOption,
  parsePagination
} from "../utils/validation.js";

const optionalId = (value, field) =>
  value === undefined || value === "" ? undefined : parseId(value, field);

export const auditService = {
  async listAuditLogs(query = {}) {
    const pagination = parsePagination(query, { defaultLimit: 20 });

    const filters = {
      action: parseOption(query.action, "action", AUDIT_ACTIONS),
      actorId: optionalId(query.actorId, "actorId"),
      targetType: parseOption(query.targetType, "targetType", ["user", "incident", "sla_policy"]),
      targetId: optionalId(query.targetId, "targetId"),
      from: parseDateTime(query.from, "from"),
      to: parseDateTime(query.to, "to")
    };

    if (filters.targetId && !filters.targetType) {
      throw new AppError("targetId requires targetType", 400);
    }

    if (filters.from && filters.to && filters.from >= filters.to) {
      throw new AppError("from must be earlier than to", 400);
    }

    const page = await auditLogRepository.findPage({
      ...filters,
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      data: page.data,
      pagination: buildPagination(page.total, pagination)
    };
  }
};
