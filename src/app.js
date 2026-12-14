
import express from "express";
import swaggerUi from "swagger-ui-express";

import incidentRoutes from "./routes/incident.routes.js";
import authRoutes from "./routes/auth.routes.js";
import { requireTrustedOrigin } from "./middlewares/require-origin.middleware.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import swaggerSpec from "./config/swagger.js";

const app = express();

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

// CORS must run before authentication and API routes.
app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin === allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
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

app.use(express.json());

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

// Error handling
app.use(errorMiddleware);

export default app;
