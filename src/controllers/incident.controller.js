
import { incidentService } from "../services/incident.service.js";
import { AppError } from "../utils/app-error.js";
import { parseId } from "../utils/validation.js";
import { auditContext } from "../utils/audit-context.js";
import { slaService } from "../services/sla.service.js";

export const incidentController = {
  async create(req, res, next) {
    try {
      const incident = await incidentService.createIncident({
        ...req.body,
        createdBy: req.user.id
      });

      return res.status(201).json({
        success: true,
        message: "Incident created successfully",
        data: incident
      });
    } catch (error) {
      next(error);
    }
  },

  async findAll(req, res, next) {
    try {
      // El usuario nunca puede ampliar su alcance de acceso: el admin ve
      // todo; el resto, solo los incidentes que creó.
      const scope = req.user.role === "admin"
        ? {}
        : { scopeCreatedBy: req.user.id };

      const result = await incidentService.getAllIncidents(req.query, {
        ...scope,
        currentUserId: req.user.id
      });

      return res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  },

  async stats(req, res, next) {
    try {
      // Mismo alcance que los listados: admin todo, técnico lo asignado,
      // usuario lo que creó.
      const scope =
        req.user.role === "admin"
          ? {}
          : req.user.role === "technician"
            ? { scopeAssignedTo: req.user.id }
            : { scopeCreatedBy: req.user.id };

      const data = await incidentService.getStats(req.query, scope);

      return res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Contadores de las colas de trabajo. Admin: todos los incidentes;
   * técnico: los asignados a él. Un usuario común no trabaja colas.
   */
  async queues(req, res, next) {
    try {
      if (req.user.role !== "admin" && req.user.role !== "technician") {
        throw new AppError("Only administrators and technicians can access work queues", 403);
      }

      const scope = req.user.role === "technician" ? { scopeAssignedTo: req.user.id } : {};

      // Antes de contar, revisar si algo venció (como mucho una vez por minuto).
      await slaService.maybeSweepAlerts();

      const data = await incidentService.getQueueCounts(scope, req.user.id);

      return res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async findAssigned(req, res, next) {
    try {
      if (req.user.role !== "technician") {
        throw new AppError(
          "Only technicians can access their assigned incidents",
          403
        );
      }

      // Mismos filtros que el listado general, siempre limitado a los
      // incidentes asignados al técnico autenticado.
      const result = await incidentService.getAllIncidents(
        { ...req.query, assignedTo: undefined, unassigned: undefined },
        { scopeAssignedTo: req.user.id, currentUserId: req.user.id }
      );

      return res.status(200).json({
        success: true,
        total: result.pagination.totalItems,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  },

  async findById(req, res, next) {
    try {
      const id = parseId(req.params.id, "incident ID");

      // Admin: cualquier incidente. El resto: los que creó o los que tiene
      // asignados (la misma regla que el historial).
      const filters =
        req.user.role === "admin"
          ? {}
          : { visibleTo: req.user.id };

      const incident = await incidentService.getIncidentById(id, filters);

      if (!incident) {
        throw new AppError("Incident not found", 404, { code: "INCIDENT_NOT_FOUND" });
      }

      return res.status(200).json({
        success: true,
        data: incident
      });
    } catch (error) {
      next(error);
    }
  },

  async findHistory(req, res, next) {
    try {
      const id = parseId(req.params.id, "incident ID");

      const history = await incidentService.getIncidentHistory(
        id,
        req.user
      );

      return res.status(200).json({
        success: true,
        total: history.length,
        data: history
      });
    } catch (error) {
      next(error);
    }
  },

  async findComments(req, res, next) {
    try {
      const id = parseId(req.params.id, "incident ID");
      const comments = await incidentService.getIncidentComments(id, req.user);

      return res.status(200).json({
        success: true,
        total: comments.length,
        data: comments
      });
    } catch (error) {
      next(error);
    }
  },

  async addComment(req, res, next) {
    try {
      const id = parseId(req.params.id, "incident ID");
      const comment = await incidentService.addIncidentComment(id, req.user, req.body);

      return res.status(201).json({
        success: true,
        message: "Comment added successfully",
        data: comment
      });
    } catch (error) {
      next(error);
    }
  },

  async updateStatus(req, res, next) {
    try {
      const id = parseId(req.params.id, "incident ID");

      const { status } = req.body;
      let incident;

      if (req.user.role === "admin") {
        // Solo los cambios hechos por un admin van a la auditoría; los del
        // técnico quedan en el historial del incidente.
        incident = await incidentService.updateIncidentStatus(
          id,
          status,
          req.user.id,
          auditContext(req)
        );
      } else if (req.user.role === "technician") {
        incident = await incidentService.updateAssignedIncidentStatus(
          id,
          status,
          req.user.id
        );
      } else {
        throw new AppError(
          "You are not authorized to update incident status",
          403
        );
      }

      return res.status(200).json({
        success: true,
        message: "Incident status updated successfully",
        data: incident
      });
    } catch (error) {
      next(error);
    }
  },

  async updatePriority(req, res, next) {
    try {
      if (req.user.role !== "admin") {
        throw new AppError("You are not authorized to update incident priority", 403);
      }

      const id = parseId(req.params.id, "incident ID");

      const incident = await incidentService.updateIncidentPriority(
        id,
        req.body.priority,
        auditContext(req)
      );

      return res.status(200).json({
        success: true,
        message: "Incident priority updated successfully",
        data: incident
      });
    } catch (error) {
      next(error);
    }
  },

  async assignTechnician(req, res, next) {
    try {
      if (req.user.role !== "admin") {
        throw new AppError("You are not authorized to assign technicians", 403);
      }

      const id = parseId(req.params.id, "incident ID");
      const technicianId = parseId(req.body.technicianId, "technicianId");

      const incident = await incidentService.assignIncident(
        id,
        technicianId,
        auditContext(req)
      );

      return res.status(200).json({
        success: true,
        message: "Technician assigned successfully",
        data: incident
      });
    } catch (error) {
      next(error);
    }
  }
};
