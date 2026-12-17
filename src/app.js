import express from "express";
import swaggerUi from "swagger-ui-express";

import incidentRoutes from "./routes/incident.routes.js";
import authRoutes from "./routes/auth.routes.js";
import userRoutes from "./routes/user.routes.js";
import auditRoutes from "./routes/audit.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import slaRoutes from "./routes/sla.routes.js";
import { requireTrustedOrigin } from "./middlewares/require-origin.middleware.js";
import { allowedOrigins } from "./config/allowed-origins.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import { normalizeJsonBody } from "./middlewares/normalize-body.middleware.js";
import swaggerSpec from "./config/swagger.js";
import { AppError } from "./utils/app-error.js";

const app = express();

// No anunciar la tecnología del servidor (header X-Powered-By: Express).
app.disable("x-powered-by");

const isProduction = () => process.env.NODE_ENV === "production";

// La documentación interactiva es para desarrollo: en producción no se
// publica el mapa completo de la API.
function onlyOutsideProduction(req, res, next) {
  if (isProduction()) {
    return next(new AppError("Route not found", 404, { code: "ROUTE_NOT_FOUND" }));
  }

  return next();
}

// CORS for local development (npm run dev). In production, API Gateway
// answers preflights and replaces these headers with its own CorsConfiguration
// (template.yaml). Both use the same origin list: FRONTEND_ORIGINS.
// CORS must run before authentication and API routes.
app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");

    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, OPTIONS"
    );

    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Accept"
    );

    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

// El body más grande válido (una descripción de 5000 caracteres) entra
// con holgura en 32 KB.
app.use(express.json({ limit: "32kb" }));
app.use(normalizeJsonBody);

// OpenAPI specification
app.get("/api-docs.json", onlyOutsideProduction, (req, res) => {
  return res.status(200).json(swaggerSpec);
});

// Swagger UI
app.use(
  "/api-docs",
  onlyOutsideProduction,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec)
);

// Health check
app.get("/health", (req, res) => {
  return res.status(200).json({
    status: "OK",
    message: "DevDesk API is running"
  });
});

// API routes
app.use("/auth", requireTrustedOrigin, authRoutes);
app.use("/incidents", incidentRoutes);
app.use("/users", userRoutes);
app.use("/audit-logs", auditRoutes);
app.use("/notifications", notificationRoutes);
app.use("/sla", slaRoutes);

// Ruta inexistente: respuesta JSON como el resto de la API.
app.use((req, res, next) => {
  next(new AppError("Route not found", 404, { code: "ROUTE_NOT_FOUND" }));
});

// Error handling
app.use(errorMiddleware);

export default app;
