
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
    path: "/auth",
    maxAge: REFRESH_COOKIE_MAX_AGE
  };
}

function clearRefreshCookie(res) {
  const options = getCookieOptions();

  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: options.httpOnly,
    secure: options.secure,
    sameSite: options.sameSite,
    path: options.path
  });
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
  res.cookie(
    REFRESH_COOKIE_NAME,
    token,
    getCookieOptions()
  );
}

export const authController = {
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
