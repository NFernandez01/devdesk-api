
import { authService } from "../services/auth.service.js";
import {
  recordLoginFailure,
  resetLoginFailures
} from "../middlewares/rate-limit.middleware.js";

const REFRESH_COOKIE_NAME = "devdesk_refresh";
const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

function getCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    // Frontend y API están en sitios distintos: para el navegador es una
    // cookie de terceros. "Partitioned" (CHIPS) la ata al sitio del
    // frontend, y así Chrome la acepta aunque bloquee cookies de terceros.
    partitioned: isProduction,
    path: "/auth",
    maxAge: REFRESH_COOKIE_MAX_AGE
  };
}

function cookieAttributes(options) {
  return {
    httpOnly: options.httpOnly,
    secure: options.secure,
    sameSite: options.sameSite,
    partitioned: options.partitioned,
    path: options.path
  };
}

// Antes de usar "Partitioned", la cookie se guardaba sin partición. El
// navegador las trata como dos cookies distintas con el mismo nombre: si
// quedara la vieja, podría enviarse un token ya rotado y disparar la
// detección de reuso. Por eso, cada vez que se escribe o borra la cookie
// particionada, también se borra la versión sin partición.
function clearLegacyUnpartitionedCookie(res, options) {
  if (!options.partitioned) {
    return;
  }

  res.clearCookie(REFRESH_COOKIE_NAME, {
    ...cookieAttributes(options),
    partitioned: false
  });
}

function clearRefreshCookie(res) {
  const options = getCookieOptions();

  clearLegacyUnpartitionedCookie(res, options);
  res.clearCookie(REFRESH_COOKIE_NAME, cookieAttributes(options));
}

function getRefreshToken(req) {
  const cookieHeader = req.headers.cookie;

  if (!cookieHeader) {
    return null;
  }

  const cookies = cookieHeader.split(";");

  for (const cookie of cookies) {
    const separatorIndex = cookie.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const name = cookie.slice(0, separatorIndex).trim();
    const value = cookie.slice(separatorIndex + 1).trim();

    if (name === REFRESH_COOKIE_NAME) {
      return decodeURIComponent(value);
    }
  }

  return null;
}

function setRefreshCookie(res, token) {
  const options = getCookieOptions();

  clearLegacyUnpartitionedCookie(res, options);
  res.cookie(REFRESH_COOKIE_NAME, token, options);
}

export const authController = {
  async updatePreferences(req, res, next) {
    try {
      const user = await authService.updatePreferences(req.user.id, req.body);
      return res.status(200).json({
        success: true,
        message: "Preferences updated successfully",
        data: user
      });
    } catch (error) {
      next(error);
    }
  },

  async updateProfile(req, res, next) {
    try {
      const user = await authService.updateProfile(req.user.id, req.body);
      return res.status(200).json({
        success: true,
        message: "Profile updated successfully",
        data: user
      });
    } catch (error) {
      next(error);
    }
  },

  async register(req, res, next) {
    try {
      const result = await authService.register(req.body);

      setRefreshCookie(res, result.refreshToken);

      return res.status(201).json({
        success: true,
        message: "User registered successfully",
        data: {
          user: result.user,
          token: result.token
        }
      });
    } catch (error) {
      next(error);
    }
  },

  async login(req, res, next) {
    try {
      let result;

      try {
        result = await authService.login(req.body);
      } catch (error) {
        // Credenciales inválidas: cuenta como intento fallido para ese email.
        if (error.statusCode === 401) {
          await recordLoginFailure(req.body?.email);
        }

        throw error;
      }

      await resetLoginFailures(req.body?.email);

      setRefreshCookie(res, result.refreshToken);

      return res.status(200).json({
        success: true,
        message: "Login successful",
        data: {
          user: result.user,
          token: result.token
        }
      });
    } catch (error) {
      next(error);
    }
  },

  async refresh(req, res, next) {
    try {
      const refreshToken = getRefreshToken(req);
      const result = await authService.refresh(refreshToken);

      setRefreshCookie(res, result.refreshToken);

      return res.status(200).json({
        success: true,
        message: "Token refreshed successfully",
        data: {
          user: result.user,
          token: result.token
        }
      });
    } catch (error) {
      next(error);
    }
  },

  async logout(req, res, next) {
    try {
      const refreshToken = getRefreshToken(req);

      await authService.logout(refreshToken);

      clearRefreshCookie(res);

      return res.status(200).json({
        success: true,
        message: "Logout successful"
      });
    } catch (error) {
      next(error);
    }
  }
};
