export class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function badRequest(message = 'Request validation failed') {
  return new AppError(400, 'INVALID_INPUT', message);
}

export function forbidden(message = 'Insufficient permissions') {
  return new AppError(403, 'FORBIDDEN', message);
}

export function companyNotFound() {
  return new AppError(404, 'COMPANY_NOT_FOUND', 'Company not found');
}
