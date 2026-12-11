
import { incidentRepository } from "../repositories/incident.repository.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";

const allowedPriorities = ["low", "medium", "high", "critical"];

const allowedStatuses = [
  "open",
  "in_progress",
  "resolved",
  "closed"
];

export const incidentService = {
  async createIncident(data) {
    if (!data.title?.trim()) {
      throw new AppError("Title is required", 400);
    }

    if (!data.description?.trim()) {
      throw new AppError("Description is required", 400);
    }

    if (!data.createdBy) {
      throw new AppError("CreatedBy is required", 400);
    }

    const priority = data.priority || "medium";

    if (!allowedPriorities.includes(priority)) {
      throw new AppError("Invalid incident priority", 400);
    }

    return incidentRepository.create({
      ...data,
      priority
    });
  },

  async getAllIncidents(filters = {}) {
    return incidentRepository.findAll(filters);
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
