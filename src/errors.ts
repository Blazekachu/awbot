export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    message: string,
    options: { statusCode: number; code: string; details?: unknown },
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.details = options.details;
  }
}

export class ValidationError extends AppError {
  constructor(message = "validation_error", details?: unknown) {
    super(message, {
      statusCode: 422,
      code: "validation_error",
      details,
    });
    this.name = "ValidationError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "unauthorized", details?: unknown) {
    super(message, {
      statusCode: 401,
      code: "unauthorized",
      details,
    });
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "forbidden", details?: unknown) {
    super(message, {
      statusCode: 403,
      code: "forbidden",
      details,
    });
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends AppError {
  constructor(message = "not_found", details?: unknown) {
    super(message, {
      statusCode: 404,
      code: "not_found",
      details,
    });
    this.name = "NotFoundError";
  }
}

export class NotReadyError extends AppError {
  constructor(message = "not_ready", details?: unknown) {
    super(message, {
      statusCode: 503,
      code: "not_ready",
      details,
    });
    this.name = "NotReadyError";
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
