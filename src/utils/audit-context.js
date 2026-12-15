import { getClientIp } from "./client-ip.js";

/**
 * Datos de quién hace la acción y desde dónde, para el registro de
 * auditoría. La IP sale de API Gateway (no de X-Forwarded-For, que el
 * cliente puede inventar). El user agent se recorta: es texto del cliente.
 */
export function auditContext(req) {
  const ip = getClientIp(req);
  const userAgent = req.get("user-agent");

  return {
    actorId: req.user.id,
    ip: ip && ip !== "unknown" ? String(ip).slice(0, 45) : null,
    userAgent: typeof userAgent === "string" && userAgent ? userAgent.slice(0, 255) : null
  };
}
