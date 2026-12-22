/** Typed API errors, safe to import from services and tests. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const errors = {
  badRequest: (msg = "Bad request", details?: unknown) => new ApiError(400, "bad_request", msg, details),
  unauthorized: (msg = "Authentication required") => new ApiError(401, "unauthorized", msg),
  forbidden: (msg = "You do not have permission to perform this action") => new ApiError(403, "forbidden", msg),
  notFound: (msg = "Not found") => new ApiError(404, "not_found", msg),
  conflict: (msg = "Conflict") => new ApiError(409, "conflict", msg),
  serviceUnavailable: (msg = "Service unavailable") => new ApiError(503, "service_unavailable", msg),
  tooMany: (msg = "Too many requests, please slow down") => new ApiError(429, "rate_limited", msg),
};
