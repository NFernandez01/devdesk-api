import { slaAlertRepository } from "../repositories/sla-alert.repository.js";
import { slaPolicyRepository } from "../repositories/sla-policy.repository.js";
import { AppError } from "../utils/app-error.js";
import { parseOption } from "../utils/validation.js";

const allowedPriorities = ["low", "medium", "high", "critical"];

// Un año, igual que la restricción de la tabla.
const MAX_MINUTES = 525600;

// Cada cuánto, como mínimo, se buscan vencimientos al atender pedidos.
const SWEEP_INTERVAL_MS = 60_000;

let lastSweepAt = 0;
let runningSweep = null;

function parseMinutes(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_MINUTES) {
    throw new AppError(`${field} must be an integer between 1 and ${MAX_MINUTES} minutes`, 400);
  }

  return value;
}

export const slaService = {
  async listPolicies() {
    return slaPolicyRepository.findAll();
  },

  async updatePolicy(priorityParam, data = {}, audit = null) {
    const priority = parseOption(priorityParam, "priority", allowedPriorities);

    if (!priority) {
      throw new AppError("Priority is required", 400);
    }

    const firstResponseMinutes = parseMinutes(data.firstResponseMinutes, "firstResponseMinutes");
    const resolutionMinutes = parseMinutes(data.resolutionMinutes, "resolutionMinutes");

    if (resolutionMinutes < firstResponseMinutes) {
      throw new AppError("resolutionMinutes must be greater than or equal to firstResponseMinutes", 400, { code: "SLA_RESOLUTION_BEFORE_RESPONSE" });
    }

    const policy = await slaPolicyRepository.update(
      priority,
      { firstResponseMinutes, resolutionMinutes },
      audit
    );

    if (!policy) {
      throw new AppError("SLA policy not found", 404, { code: "SLA_POLICY_NOT_FOUND" });
    }

    return policy;
  },

  /**
   * Busca vencimientos y crea los avisos. Devuelve cuántos avisos creó.
   */
  async sweepAlerts() {
    return slaAlertRepository.sweep();
  },

  /**
   * Barrido "a demanda": la API no tiene un proceso programado, así que los
   * vencimientos se revisan cuando alguien consulta sus avisos o sus colas,
   * como mucho una vez por minuto por instancia. Un error acá no debe
   * romper la consulta: se registra y se sigue.
   *
   * SLA_ALERTS_AUTO=false lo apaga (los tests lo llaman directamente).
   */
  async maybeSweepAlerts() {
    if (process.env.SLA_ALERTS_AUTO === "false") {
      return;
    }

    if (runningSweep) {
      return runningSweep;
    }

    if (Date.now() - lastSweepAt < SWEEP_INTERVAL_MS) {
      return;
    }

    lastSweepAt = Date.now();

    runningSweep = slaAlertRepository
      .sweep()
      .catch((error) => {
        console.error("SLA alert sweep failed:", error);
      })
      .finally(() => {
        runningSweep = null;
      });

    return runningSweep;
  }
};
