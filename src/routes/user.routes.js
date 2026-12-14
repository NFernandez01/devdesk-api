import { Router } from "express";

import { userController } from "../controllers/user.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/require-admin.middleware.js";

const router = Router();

// Todas las rutas de usuarios requieren autenticación y rol admin.
router.use(authenticateToken, requireAdmin);

router.get("/", userController.getUsers);
router.post("/", userController.createUser);
router.patch("/:id/role", userController.updateUserRole);
router.patch("/:id/status", userController.updateUserStatus);

export default router;
