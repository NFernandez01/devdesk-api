import express from "express";
import swaggerUi from "swagger-ui-express";

import incidentRoutes from "./routes/incident.routes.js";
import authRoutes from "./routes/auth.routes.js";
import userRoutes from "./routes/user.routes.js";
import { requireTrustedOrigin } from "./middlewares/require-origin.middleware.js";
import { allowedOrigins } from "./config/allowed-origins.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import { normalizeJsonBody } from "./middlewares/normalize-body.middleware.js";
import swaggerSpec from "./config/swagger.js";

const app = express();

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
app.get("/api-docs.json", (req, res) => {
  return res.status(200).json(swaggerSpec);
});

// Swagger UI
app.use(
  "/api-docs",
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

// Error handling
app.use(errorMiddleware);

export default app;
