
import express from "express";
import swaggerUi from "swagger-ui-express";

import incidentRoutes from "./routes/incident.routes.js";
import authRoutes from "./routes/auth.routes.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import swaggerSpec from "./config/swagger.js";

const app = express();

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
app.use("/auth", authRoutes);
app.use("/incidents", incidentRoutes);

// Error handling
app.use(errorMiddleware);

export default app;
