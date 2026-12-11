
export function errorMiddleware(error, req, res, next) {
  const statusCode = error.statusCode || 500;

  if (statusCode >= 500) {
    console.error("[ERROR]", error);
  }

  return res.status(statusCode).json({
    success: false,
    message: error.statusCode
      ? error.message
      : "Internal server error"
  });
}
