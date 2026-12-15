
import { incidentRepository } from "../repositories/incident.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";
import { LIMITS, requireText } from "../utils/validation.js";

const allowedPriorities = ["low", "medium", "high", "critical"];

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

  async getAllIncidents(filters = {}) {
    const parsePositiveInteger = (value, defaultValue) => {
      if (value === undefined) {
        return defaultValue;
      }

      if (typeof value === "number") {
        return value;
      }

      if (
        typeof value !== "string" ||
        !/^[1-9]\d*$/.test(value)
      ) {
        return NaN;
      }

      return Number(value);
    };

    const page = parsePositiveInteger(filters.page, 1);
    const limit = parsePositiveInteger(filters.limit, 10);

    if (!Number.isSafeInteger(page) || page < 1) {
      throw new AppError("Page must be a positive integer", 400);
    }

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new AppError("Limit must be between 1 and 100", 400);
    }

    if (
      filters.status !== undefined &&
      !allowedStatuses.includes(filters.status)
    ) {
      throw new AppError("Invalid incident status filter", 400);
    }

    if (
      filters.priority !== undefined &&
      !allowedPriorities.includes(filters.priority)
    ) {
      throw new AppError("Invalid incident priority filter", 400);
    }

    const search = typeof filters.search === "string"
      ? filters.search.trim()
      : "";

    if (search.length > LIMITS.search) {
      throw new AppError(
        `Search must not exceed ${LIMITS.search} characters`,
        400
      );
    }

    const result = await incidentRepository.findAll({
      ...filters,
      page,
      limit,
      search
    });

    const totalPages = Math.ceil(result.total / limit);

    return {
      data: result.data,
      pagination: {
        page,
        limit,
        totalItems: result.total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1
      }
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

  async getAssignedIncidents(technicianId) {
    if (!technicianId) {
      throw new AppError("Technician ID is required", 400);
    }

    const technician = await userRepository.findById(technicianId);

    if (!technician) {
      throw new AppError("Technician not found", 404);
    }

    if (technician.role !== "technician") {
      throw new AppError("User must have technician role", 403);
    }

    return incidentRepository.findAssignedToTechnician(technicianId);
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