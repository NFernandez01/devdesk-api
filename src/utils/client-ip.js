import { getCurrentInvoke } from "@codegenie/serverless-express";

/**
 * IP real del cliente.
 *
 * En Lambda se usa la IP que registra API Gateway (requestContext.http.sourceIp).
 * NO se usa el header X-Forwarded-For: lo puede enviar el propio cliente con
 * cualquier valor, y alcanzaría con cambiarlo en cada pedido para evadir el límite.
 *
 * En local (npm run dev / tests) no hay evento de Lambda: se usa la IP del socket.
 */
export function getClientIp(req) {
  const sourceIp = getCurrentInvoke().event?.requestContext?.http?.sourceIp;

  return sourceIp || req.socket?.remoteAddress || "unknown";
}
