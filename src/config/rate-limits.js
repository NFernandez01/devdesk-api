// Límites de intentos para los endpoints de autenticación.
// windowSeconds: duración de la ventana. limit: intentos permitidos en ella.
export const authRateLimits = {
  // Todos los intentos de login desde una misma IP.
  loginByIp: {
    prefix: "login:ip",
    limit: 10,
    windowSeconds: 15 * 60
  },

  // Solo los intentos FALLIDOS contra un mismo email.
  // Un login exitoso reinicia el contador.
  loginFailuresByEmail: {
    prefix: "login:email",
    limit: 5,
    windowSeconds: 15 * 60
  },

  // Registros desde una misma IP.
  registerByIp: {
    prefix: "register:ip",
    limit: 5,
    windowSeconds: 60 * 60
  },
  profileByUser: {
    prefix: "profile:user",
    limit: 10,
    windowSeconds: 15 * 60
  }
};

export const RATE_LIMIT_MESSAGE =
  "Too many attempts. Please try again later.";
