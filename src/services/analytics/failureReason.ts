export type FailureReason =
  | 'network'
  | 'invalid_request'
  | 'invalid_file'
  | 'not_allowed'
  | 'not_found'
  | 'rate_limited'
  | 'server_error'
  | 'unknown';

/** The selected file cannot be uploaded (type, size, unreadable). */
export class InvalidFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFileError';
  }
}

/**
 * Sort an error into a fixed category. The message itself is never sent: it
 * comes from the server and could contain anything.
 */
export function failureReason(error: unknown): FailureReason {
  if (error instanceof InvalidFileError) return 'invalid_file';

  const { status, name, message } = (error ?? {}) as {
    status?: unknown;
    name?: unknown;
    message?: unknown;
  };
  if (typeof status === 'number') {
    if (status === 401 || status === 403) return 'not_allowed';
    if (status === 404) return 'not_found';
    if (status === 429) return 'rate_limited';
    if (status >= 500) return 'server_error';
    if (status >= 400) return 'invalid_request';
  }
  // fetch reports "no connection" as a TypeError without a status.
  if (name === 'TypeError' || /network/i.test(String(message ?? ''))) {
    return 'network';
  }
  return 'unknown';
}
