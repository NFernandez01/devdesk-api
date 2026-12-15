
import { incidentRepository } from "../repositories/incident.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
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

// Columnas por las que se puede ordenar un listado.
const allowedSorts = ["created_at", "updated_at", "priority"];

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
    return incidentRepository.create({
      title,
      description,
      priority,
      createdBy: data.createdBy
    });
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

    const sortBy = parseOption(query.sortBy, "sortBy", allowedSorts, "created_at");
    const order = parseOption(query.order, "order", ["asc", "desc"], "desc");

    const result = await incidentRepository.findAll({
      ...scope,
      status,
      priority,
      search,
      assignedTo,
      unassigned,
      createdFrom,
      createdTo,
      sortBy,
      order,
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      data: result.data,
      pagination: buildPagination(result.total, pagination)
    };
  },

  async getIncidentById(id, filters = {}) {
    return incidentRepository.findById(id, filters);
  },

  async getIncidentHistory(id, user) {
    if (!user?.id || !user?.role) {
      throw new AppError("Authenticated user is required", 401);
    }

    const history = await incidentRepository.findHistory(id, user);

    if (history === null) {
      throw new AppError("Incident not found", 404);
    }

    return history;
  },

  async updateIncidentStatus(id, status, changedBy) {
    if (!allowedStatuses.includes(status)) {
      throw new AppError("Invalid incident status", 400);
    }

    if (!changedBy) {
      throw new AppError("User ID is required", 400);
    }

    const incident = await incidentRepository.updateStatusWithHistory(
      id,
      status,
      changedBy
    );

    if (!incident) {
      throw new AppError("Incident not found", 404);
    }

    return incident;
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
      throw new AppError("Incident not found", 404);
    }

    return incident;
  },

  async updateIncidentPriority(id, priority) {
    if (!allowedPriorities.includes(priority)) {
      throw new AppError("Invalid incident priority", 400);
    }

    const incident = await incidentRepository.updatePriority(id, priority);

    if (!incident) {
      throw new AppError("Incident not found", 404);
    }

    return incident;
  },

  async assignIncident(id, technicianId) {
    const technician = await userRepository.findById(technicianId);

    if (!technician) {
      throw new AppError("Technician not found", 404);
    }

    if (technician.role !== "technician") {
      throw new AppError("Assigned user must have technician role", 400);
    }

    // Un técnico desactivado no puede entrar: el incidente quedaría
    // asignado a alguien que no puede atenderlo.
    if (!technician.is_active) {
      throw new AppError("Assigned technician is inactive", 400);
    }

    const incident = await incidentRepository.assignTechnician(
      id,
      technicianId
    );

    if (!incident) {
      throw new AppError("Incident not found", 404);
    }

    return incident;
  }
};