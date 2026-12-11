import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { log } from './logger.js';

/** An error whose message is safe to show to the user. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, details?: Record<string, string>) => new HttpError(400, message, details);
export const unauthorized = (message = 'Please sign in to continue.') => new HttpError(401, message);
export const forbidden = (message = 'You do not have permission to do that.') => new HttpError(403, message);
export const notFound = (message = 'Not found.') => new HttpError(404, message);
export const conflict = (message: string, details?: Record<string, string>) => new HttpError(409, message, details);

interface PgError {
  code?: string;
  message: string;
  constraint?: string;
}

function isPgError(error: unknown): error is PgError {
  return typeof error === 'object' && error !== null && typeof (error as PgError).code === 'string' && /^[0-9A-Z]{5}$/.test((error as PgError).code!);
}

/** Converts known database errors into responses; everything else becomes a generic 500. */
function fromDatabase(error: PgError): HttpError | null {
  switch (error.code) {
    case 'P0001': // RAISE EXCEPTION in a Matchify database function: written for people.
      return new HttpError(409, error.message);
    case '23505':
      return conflict('That record already exists.');
    case '23P01':
      return conflict('That time overlaps an existing slot on this court.');
    case '23503':
      return badRequest('That refers to something that does not exist.');
    case '23514':
      return badRequest('Some values are not allowed.');
    default:
      return null;
  }
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No endpoint for ${req.method} ${req.path}.`));
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let http: HttpError | null = null;
  if (error instanceof HttpError) http = error;
  else if (error instanceof ZodError) {
    const details: Record<string, string> = {};
    for (const issue of error.issues) {
      const key = issue.path.join('.') || 'body';
      details[key] ??= issue.message;
    }
    http = badRequest(Object.values(details)[0] ?? 'Invalid request.', details);
  } else if (isPgError(error)) http = fromDatabase(error);
  else if (error?.type === 'entity.parse.failed') http = badRequest('The request body is not valid JSON.');
  else if (error?.type === 'entity.too.large') http = new HttpError(413, 'The request body is too large.');

  if (!http) {
    log.error('unhandled error', { requestId: req.id, method: req.method, path: req.path, error });
    http = new HttpError(500, 'Something went wrong on our side. Please try again.');
    // The id lets a user report the problem and lets us find this exact log line; it reveals nothing else.
    res.status(500).json({ message: http.message, requestId: req.id });
    return;
  }
  res.status(http.status).json(http.details ? { message: http.message, errors: http.details } : { message: http.message });
};
