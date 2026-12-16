import { authRateLimitRepository } from "../repositories/auth-rate-limit.repository.js";
import { authRateLimits, RATE_LIMIT_MESSAGE } from "../config/rate-limits.js";
import { getClientIp } from "../utils/client-ip.js";
import { AppError } from "../utils/app-error.js";

// Proporción de pedidos que aprovechan para borrar contadores vencidos,
// así la tabla no crece indefinidamente sin necesitar un proceso aparte.
const CLEANUP_PROBABILITY = 0.01;

function normalizeEmail(email) {
  return typeof email === "string"
    ? email.trim().toLowerCase()
    : "";
}

function loginEmailKey(email) {
  return `${authRateLimits.loginFailuresByEmail.prefix}:${email}`;
}

function tooManyAttempts(res, retryAfterSeconds) {
  res.setHeader("Retry-After", String(Math.max(retryAfterSeconds, 1)));

  return new AppError(RATE_LIMIT_MESSAGE, 429);
}

/**
 * Cuenta cada pedido de la IP y rechaza con 429 al superar el límite.
 */
export function limitByIp(rule) {
  return limitByKey(rule, (req) => getClientIp(req));
}

export function limitByUser(rule) {
  return limitByKey(rule, (req) => req.user.id);
}

function limitByKey(rule, getKey) {
  return async (req, res, next) => {
    try {
      const key = `${rule.prefix}:${getKey(req)}`;
      const counter = await authRateLimitRepository.hit(key, rule.windowSeconds);

      if (counter.hits > rule.limit) {
        return next(tooManyAttempts(res, counter.retry_after_seconds));
      }

      if (Math.random() < CLEANUP_PROBABILITY) {
        await authRateLimitRepository.deleteExpired();
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Rechaza el login si el email acumuló demasiados intentos fallidos.
 * No suma intentos: eso lo hace recordLoginFailure cuando el login falla.
 */
export async function rejectLockedLoginEmail(req, res, next) {
  try {
    const email = normalizeEmail(req.body?.email);

    if (!email) {
      return next();
    }

    const counter = await authRateLimitRepository.find(loginEmailKey(email));

    if (counter && counter.hits >= authRateLimits.loginFailuresByEmail.limit) {
      return next(tooManyAttempts(res, counter.retry_after_seconds));
    }

    next();
  } catch (error) {
    next(error);
  }
}

export async function recordLoginFailure(email) {
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail) {
    return;
  }

  await authRateLimitRepository.hit(
    loginEmailKey(normalizedEmail),
    authRateLimits.loginFailuresByEmail.windowSeconds
  );
}

export async function resetLoginFailures(email) {
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail) {
    return;
  }

  await authRateLimitRepository.clear(loginEmailKey(normalizedEmail));
}
