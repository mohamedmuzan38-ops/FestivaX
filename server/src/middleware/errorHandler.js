export class AppError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function errorHandler(err, _req, res, _next) {
  const status = err.status || 500;
  if (status >= 500) {
    console.error('[FestivaX ERROR]', err);
  }
  res.status(status).json({
    error: err.message || 'Erreur interne du serveur.',
    ...(err.details ? { details: err.details } : {}),
  });
}
