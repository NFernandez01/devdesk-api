
import { incidentRepository } from "../repositories/incident.repository.js";
import { incidentCommentRepository } from "../repositories/incident-comment.repository.js";
import { incidentStatsRepository } from "../repositories/incident-stats.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { QUEUES, withSla } from "../utils/sla.js";
import {
  LIMITS,
  buildPagination,
  parseDateTime,
  parseId,
  parseOption,
  parsePagination,
  parseSearch,
  requireText
} from "../utils/validation.js";

const allowedPriorities = ["low", "medium", "high", "critical"];

// Períodos que acepta el dashboard (en días).
const allowedStatsPeriods = ["7", "30", "90"];

// Nombre de zona horaria IANA (por ejemplo, America/Argentina/Buenos_Aires).
const TIME_ZONE_PATTERN = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/;

/**
 * Zona horaria para contar "por día". Si no viene, UTC. Se valida con el
 * formato y con Intl, y recién después se pasa a la base como parámetro.
 */
function parseTimeZone(value) {
  if (value === undefined || value === "") {
    return "UTC";
  }

  if (typeof value !== "string" || value.length > 64 || !TIME_ZONE_PATTERN.test(value)) {
    throw new AppError("Invalid time zone", 400, { code: "INVALID_TIME_ZONE" });
  }

  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
  } catch {
    throw new AppError("Invalid time zone", 400, { code: "INVALID_TIME_ZONE" });
  }

  return value;
}

// Columnas por las que se puede ordenar un listado.
const allowedSorts = ["created_at", "updated_at", "priority", "sla_due"];

const allowedStatuses = [
  "open",
  "in_progress",
  "resolved",
  "closed"
];

export const incidentService = {
  async createIncident(data) {
    const title = requireText(data.title, "Title", {
      max: LIMITS.incidentTitle
    });

    const description = requireText(data.description, "Description", {
      max: LIMITS.incidentDescription,
      multiline: true
    });

    if (!data.createdBy) {
      throw new AppError("CreatedBy is required", 400);
    }

    const priority = data.priority ?? "medium";

    if (!allowedPriorities.includes(priority)) {
      throw new AppError("Invalid incident priority", 400);
    }

    // Solo se guardan los campos validados, ya recortados.
    return withSla(await incidentRepository.create({
      title,
      description,
      priority,
      createdBy: data.createdBy
    }));
  },

  /**
   * Lista paginada con filtros. "scope" limita qué incidentes puede ver el
   * usuario (los suyos o los asignados) y siempre se aplica, sin importar
   * los filtros que lleguen en la query.
   */
  async getAllIncidents(query = {}, scope = {}) {
    const pagination = parsePagination(query);

    const status = parseOption(query.status, "incident status filter", allowedStatuses);
    const priority = parseOption(query.priority, "incident priority filter", allowedPriorities);
    const search = parseSearch(query.search);

    const assignedTo = query.assignedTo === undefined || query.assignedTo === ""
      ? undefined
      : parseId(query.assignedTo, "assignedTo");

    const unassigned = parseOption(query.unassigned, "unassigned", ["true", "false"]) === "true";

    if (assignedTo && unassigned) {
      throw new AppError("Use either assignedTo or unassigned, not both", 400);
    }

    const createdFrom = parseDateTime(query.createdFrom, "createdFrom");
    const createdTo = parseDateTime(query.createdTo, "createdTo");

    if (createdFrom && createdTo && createdFrom >= createdTo) {
      throw new AppError("createdFrom must be earlier than createdTo", 400);
    }

    const queue = parseOption(query.queue, "queue", QUEUES);

    const sortBy = parseOption(query.sortBy, "sortBy", allowedSorts, "created_at");
    const order = parseOption(query.order, "order", ["asc", "desc"], "desc");

    const result = await incidentRepository.findAll({
      ...scope,
      status,
      priority,
      search,
      assignedTo,
      unassigned,
      queue,
      createdFrom,
      createdTo,
      sortBy,
      order,
      limit: pagination.limit,
      offset: pagination.offset
    });

    const now = new Date();

    return {
      data: result.data.map((incident) => withSla(incident, now)),
      pagination: buildPagination(result.total, pagination)
    };
  },

  /**
   * Estadísticas del dashboard calculadas en la base, siempre dentro del
   * alcance del usuario.
   */
  async getStats(query = {}, scope = {}) {
    const days = Number(parseOption(query.days, "days", allowedStatsPeriods, "7"));
    const timeZone = parseTimeZone(query.tz);
    const period = { days, timeZone };

    const [totals, activity, resolution, sla] = await Promise.all([
      incidentStatsRepository.totals(scope),
      incidentStatsRepository.activity(scope, period),
      incidentStatsRepository.resolution(scope, period),
      incidentStatsRepository.sla(scope, period)
    ]);

    // Porcentaje a tiempo con un decimal; null si no hubo nada que medir.
    const compliance = (inTime, total) =>
      total === 0 ? null : Math.round((inTime / total) * 1000) / 10;

    return {
      period,
      totals: {
        total: totals.total,
        open: totals.open,
        in_progress: totals.in_progress,
        resolved: totals.resolved,
        closed: totals.closed
      },
      active: {
        total: totals.active_total,
        unassigned: totals.active_unassigned,
        byPriority: {
          critical: totals.active_critical,
          high: totals.active_high,
          medium: totals.active_medium,
          low: totals.active_low
        }
      },
      activity,
      resolution: {
        count: resolution.count,
        averageHours: resolution.average_hours,
        medianHours: resolution.median_hours
      },
      sla: {
        firstResponse: {
          total: sla.responded,
          inTime: sla.responded_in_time,
          compliance: compliance(sla.responded_in_time, sla.responded)
        },
        resolution: {
          total: sla.resolved,
          inTime: sla.resolved_in_time,
          compliance: compliance(sla.resolved_in_time, sla.resolved)
        },
        active: {
          overdue: sla.overdue,
          atRisk: sla.at_risk
        }
      }
    };
  },

  /**
   * Cantidad de incidentes en cada cola, dentro del alcance del usuario.
   */
  async getQueueCounts(scope, userId) {
    const counts = await incidentStatsRepository.queueCounts(scope, userId);

    return {
      mine: counts.mine,
      unassigned: counts.unassigned,
      critical: counts.critical,
      pending: counts.pending,
      overdue: counts.overdue,
      atRisk: counts.at_risk
    };
  },

  async getIncidentById(id, filters = {}) {
    return withSla(await incidentRepository.findById(id, filters));
  },

  async getIncidentHistory(id, user) {
    if (!user?.id || !user?.role) {
      throw new AppError("Authenticated user is required", 401);
    }

    const history = await incidentRepository.findHistory(id, user);

    if (history === null) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return history;
  },

  async getIncidentComments(id, user) {
    if (!user?.id || !user?.role) {
      throw new AppError("Authenticated user is required", 401);
    }

    const comments = await incidentCommentRepository.findByIncident(id, user);

    // Inexistente o sin acceso: la misma respuesta.
    if (comments === null) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return comments;
  },

  async addIncidentComment(id, user, data = {}) {
    if (!user?.id || !user?.role) {
      throw new AppError("Authenticated user is required", 401);
    }

    const body = requireText(data.body, "Comment", {
      max: LIMITS.commentBody,
      multiline: true
    });

    const result = await incidentCommentRepository.create(id, user, body);

    if (result.error === "not_found") {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    if (result.error === "closed") {
      throw new AppError("Closed incidents cannot receive comments", 409, { code: "INCIDENT_CLOSED" });
    }

    return result.comment;
  },

  async updateIncidentStatus(id, status, changedBy, audit = null) {
    if (!allowedStatuses.includes(status)) {
      throw new AppError("Invalid incident status", 400);
    }

    if (!changedBy) {
      throw new AppError("User ID is required", 400);
    }

    const incident = await incidentRepository.updateStatusWithHistory(
      id,
      status,
      changedBy,
      null,
      audit
    );

    if (!incident) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return withSla(incident);
  },

  async updateAssignedIncidentStatus(id, status, technicianId) {
    if (!allowedStatuses.includes(status)) {
      throw new AppError("Invalid incident status", 400);
    }

    if (!technicianId) {
      throw new AppError("Technician ID is required", 400);
    }

    const incident = await incidentRepository.updateStatusWithHistory(
      id,
      status,
      technicianId,
      technicianId
    );

    if (!incident) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return withSla(incident);
  },

  async updateIncidentPriority(id, priority, audit = null) {
    if (!allowedPriorities.includes(priority)) {
      throw new AppError("Invalid incident priority", 400);
    }

    const incident = await incidentRepository.updatePriority(id, priority, audit);

    if (!incident) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return withSla(incident);
  },

  async assignIncident(id, technicianId, audit = null) {
    const technician = await userRepository.findById(technicianId);

    if (!technician) {
      throw new AppError("Technician not found", 404, { code: "TECHNICIAN_NOT_FOUND" });
    }

    if (technician.role !== "technician") {
      throw new AppError("Assigned user must have technician role", 400, { code: "NOT_A_TECHNICIAN" });
    }

    // Un técnico desactivado no puede entrar: el incidente quedaría
    // asignado a alguien que no puede atenderlo.
    if (!technician.is_active) {
      throw new AppError("Assigned technician is inactive", 400, { code: "TECHNICIAN_INACTIVE" });
    }

    const incident = await incidentRepository.assignTechnician(
      id,
      technicianId,
      audit
    );

    if (!incident) {
      throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
    }

    return withSla(incident);
  }
};