// Reglas de SLA compartidas por las consultas (SQL) y las respuestas (JS).
//
// Un objetivo (primera respuesta o resolución) está:
// - "met":      se cumplió a tiempo.
// - "breached": se cumplió tarde, o sigue pendiente y ya venció.
// - "at_risk":  sigue pendiente y le queda el último 25 % del plazo.
// - "on_track": sigue pendiente con más margen.

export const ACTIVE_STATUSES = ["open", "in_progress"];

// Fracción final del plazo en la que el objetivo pasa a "por vencer".
export const AT_RISK_FRACTION = 0.25;

const ACTIVE_SQL = "('open', 'in_progress')";

/**
 * Condiciones SQL sobre la tabla de incidentes. "p" es el prefijo de las
 * columnas (por ejemplo "i." o ""). Se apoyan en que un incidente activo
 * nunca tiene resolved_at.
 */
export function slaSql(p = "") {
  const active = `${p}status IN ${ACTIVE_SQL}`;
  // Cuándo empieza la zona "por vencer" de cada objetivo.
  const warnAt = (due) =>
    `${p}${due} - (${p}${due} - ${p}created_at) * ${AT_RISK_FRACTION}`;

  const pendingFirstResponse = `${p}first_responded_at IS NULL`;

  const overdue = `(${active} AND (
      (${pendingFirstResponse} AND NOW() > ${p}first_response_due_at)
      OR NOW() > ${p}resolution_due_at
    ))`;

  const atRisk = `(${active} AND NOT ${overdue} AND (
      (${pendingFirstResponse} AND NOW() >= ${warnAt("first_response_due_at")})
      OR NOW() >= ${warnAt("resolution_due_at")}
    ))`;

  // Próximo vencimiento pendiente (para ordenar las colas).
  const nextDue = `CASE WHEN ${active} THEN LEAST(
      CASE WHEN ${pendingFirstResponse} THEN ${p}first_response_due_at END,
      ${p}resolution_due_at
    ) END`;

  return {
    active,
    overdue,
    atRisk,
    nextDue,
    warnAt,
    pendingFirstResponse
  };
}

/**
 * Condición de cada cola de trabajo. "userId" es quien consulta (para "mine").
 * Todas, salvo "overdue" y "at_risk" que ya lo incluyen, son de incidentes
 * activos.
 */
export function queueSql(queue, userId, values, p = "") {
  const sla = slaSql(p);

  switch (queue) {
    case "mine":
      values.push(userId);
      return `(${sla.active} AND ${p}assigned_to = $${values.length})`;
    case "unassigned":
      return `(${sla.active} AND ${p}assigned_to IS NULL)`;
    case "critical":
      return `(${sla.active} AND ${p}priority = 'critical')`;
    case "pending":
      return `(${sla.active} AND ${sla.pendingFirstResponse})`;
    case "overdue":
      return sla.overdue;
    case "at_risk":
      return sla.atRisk;
    default:
      throw new Error(`Unknown queue: ${queue}`);
  }
}

export const QUEUES = ["mine", "unassigned", "critical", "pending", "overdue", "at_risk"];

function toDate(value) {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(value);
}

function targetState({ start, due, completedAt, now }) {
  if (completedAt) {
    return completedAt.getTime() <= due.getTime() ? "met" : "breached";
  }

  if (now.getTime() > due.getTime()) {
    return "breached";
  }

  const window = due.getTime() - start.getTime();
  const warnAt = due.getTime() - window * AT_RISK_FRACTION;

  return now.getTime() >= warnAt ? "at_risk" : "on_track";
}

const SEVERITY = { met: 0, on_track: 1, at_risk: 2, breached: 3 };

/**
 * Agrega a un incidente el estado de su SLA. Sin vencimientos (filas que no
 * vienen de la tabla de incidentes) lo devuelve igual.
 */
export function withSla(incident, now = new Date()) {
  if (!incident?.first_response_due_at || !incident?.resolution_due_at) {
    return incident;
  }

  const start = toDate(incident.created_at);
  const firstResponseDue = toDate(incident.first_response_due_at);
  const resolutionDue = toDate(incident.resolution_due_at);
  const respondedAt = toDate(incident.first_responded_at);
  const resolvedAt = toDate(incident.resolved_at);

  const firstResponse = targetState({ start, due: firstResponseDue, completedAt: respondedAt, now });
  const resolution = targetState({ start, due: resolutionDue, completedAt: resolvedAt, now });

  const active = ACTIVE_STATUSES.includes(incident.status);

  // Estado general: el peor de los objetivos.
  const state = SEVERITY[firstResponse] >= SEVERITY[resolution] ? firstResponse : resolution;

  const pendingDues = [
    respondedAt ? null : firstResponseDue,
    resolvedAt ? null : resolutionDue
  ].filter(Boolean);

  const nextDue = active && pendingDues.length
    ? new Date(Math.min(...pendingDues.map((date) => date.getTime())))
    : null;

  return {
    ...incident,
    sla: {
      state,
      overdue: active && (
        (!respondedAt && now.getTime() > firstResponseDue.getTime())
        || now.getTime() > resolutionDue.getTime()
      ),
      next_due_at: nextDue ? nextDue.toISOString() : null,
      first_response: {
        due_at: firstResponseDue.toISOString(),
        completed_at: respondedAt ? respondedAt.toISOString() : null,
        state: firstResponse
      },
      resolution: {
        due_at: resolutionDue.toISOString(),
        completed_at: resolvedAt ? resolvedAt.toISOString() : null,
        state: resolution
      }
    }
  };
}
