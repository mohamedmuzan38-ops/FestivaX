export class AppError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const DB_NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'EAI_AGAIN',
]);

export function resolveHttpError(err) {
  const code = err?.code || err?.cause?.code;
  const isDbNetworkIssue = DB_NETWORK_ERROR_CODES.has(code);
  const status = err?.status || (isDbNetworkIssue ? 503 : 500);
  const message = isDbNetworkIssue
    ? 'Connexion à la base de données impossible pour le moment. Vérifiez votre connexion Internet et réessayez.'
    : err?.message || 'Erreur interne du serveur.';
  return { status, message };
}

export function errorHandler(err, _req, res, _next) {
  const { status, message } = resolveHttpError(err);
  if (status >= 500) {
    console.error('[FestivaX ERROR]', err);
  }
  res.status(status).json({
    error: message,
    ...(err.details ? { details: err.details } : {}),
  });
}
