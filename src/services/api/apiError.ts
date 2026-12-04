export interface ApiError extends Error {
  /** HTTP status, when the server answered. */
  status?: number;
}

/** An Error with the server's message (or a fallback) and the HTTP status. */
export function toApiError(
  error: unknown,
  response: { status?: number } | undefined,
  fallback: string
): ApiError {
  const message = (error as { message?: string } | null | undefined)?.message;
  const result: ApiError = new Error(message || fallback);
  result.status = response?.status;
  return result;
}
