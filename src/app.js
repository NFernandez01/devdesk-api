import express from "express";
import incidentRoutes from "./routes/incident.routes.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import authRoutes from "./routes/auth.routes.js";

const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  return res.status(200).json({
    status: "OK",
    message: "DevDesk API is running"
  });
});

app.use("/incidents", incidentRoutes);
app.use("/auth", authRoutes);

app.use(errorMiddleware);

export default app;