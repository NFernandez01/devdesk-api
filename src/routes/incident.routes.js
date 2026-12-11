
import { Router } from "express";
import { incidentController } from "../controllers/incident.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(authenticateToken);

router.post("/", incidentController.create);

router.get("/", incidentController.findAll);
router.get("/assigned", incidentController.findAssigned);
router.get("/:id/history", incidentController.findHistory);
router.get("/:id", incidentController.findById);

router.patch("/:id/status", incidentController.updateStatus);
router.patch("/:id/priority", incidentController.updatePriority);
router.patch("/:id/assign", incidentController.assignTechnician);

export default router;
