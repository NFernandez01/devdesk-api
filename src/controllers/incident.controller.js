
import { incidentService } from "../services/incident.service.js";
import { AppError } from "../utils/app-error.js";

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
      const filters = {
        // Parámetros permitidos de búsqueda.
        page: req.query.page,
        limit: req.query.limit,
        status: req.query.status,
        priority: req.query.priority,
        search: req.query.search,

        // El usuario nunca puede modificar su alcance de acceso.
        ...(req.user.role === "admin"
          ? {}
          : { createdBy: req.user.id })
      };

      const result = await incidentService.getAllIncidents(filters);

      return res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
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

      const incidents = await incidentService.getAssignedIncidents(
        req.user.id
      );

      return res.status(200).json({
        success: true,
        total: incidents.length,
        data: incidents
      });
    } catch (error) {
      next(error);
    }
  },

  async findById(req, res, next) {
    try {
      const { id } = req.params;

      if (!/^[1-9]\d*$/.test(id)) {
        throw new AppError("Invalid incident ID", 400);
      }

      const filters =
        req.user.role === "admin"
          ? {}
          : { createdBy: req.user.id };

      const incident = await incidentService.getIncidentById(id, filters);

      if (!incident) {
        throw new AppError("Incident not found", 404);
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
      const { id } = req.params;

      if (!/^[1-9]\d*$/.test(id)) {
        throw new AppError("Invalid incident ID", 400);
      }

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

  async updateStatus(req, res, next) {
    try {
      const { id } = req.params;

      if (!/^[1-9]\d*$/.test(id)) {
        throw new AppError("Invalid incident ID", 400);
      }

      const { status } = req.body;
      let incident;

      if (req.user.role === "admin") {
        incident = await incidentService.updateIncidentStatus(
          id,
          status,
          req.user.id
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

      const { id } = req.params;

      if (!/^[1-9]\d*$/.test(id)) {
        throw new AppError("Invalid incident ID", 400);
      }

      const incident = await incidentService.updateIncidentPriority(
        id,
        req.body.priority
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

      const { id } = req.params;
      const { technicianId } = req.body;

      if (!/^[1-9]\d*$/.test(id)) {
        throw new AppError("Invalid incident ID", 400);
      }

      if (
        technicianId === undefined ||
        technicianId === null ||
        !/^[1-9]\d*$/.test(String(technicianId))
      ) {
        throw new AppError("Valid technicianId is required", 400);
      }

      const incident = await incidentService.assignIncident(
        id,
        technicianId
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
