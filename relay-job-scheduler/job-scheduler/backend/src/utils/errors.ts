export class AppError extends Error {
  constructor(public statusCode: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  notFound: (resource: string) => new AppError(404, 'NOT_FOUND', `${resource} not found`),
  badRequest: (message: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details),
  unauthorized: (message = 'Unauthorized') => new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (message = 'Forbidden') => new AppError(403, 'FORBIDDEN', message),
  conflict: (message: string) => new AppError(409, 'CONFLICT', message),
  validation: (details: unknown) => new AppError(422, 'VALIDATION_ERROR', 'Request validation failed', details),
};
