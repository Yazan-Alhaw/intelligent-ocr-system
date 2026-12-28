import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { DomainError } from '@ocr-mvp/core';

/**
 * Explicit HTTP error for transport-level validation or routing failures.
 */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Registers the centralized Fastify error handler using typed error checks
 * (`ZodError`, `DomainError`, `HttpError`, and Fastify 4xx status codes).
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      const details = err.issues
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ');
      return reply.status(400).send({ error: `Validation error: ${details}` });
    }

    if (err instanceof DomainError || err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.message });
    }

    const fastifyErr = err as {
      statusCode?: number;
      validation?: unknown;
      message?: string;
    };
    const message = fastifyErr.message ?? 'Internal server error';

    if (
      fastifyErr.validation ||
      (typeof fastifyErr.statusCode === 'number' &&
        fastifyErr.statusCode >= 400 &&
        fastifyErr.statusCode < 500)
    ) {
      return reply.status(fastifyErr.statusCode ?? 400).send({ error: message });
    }

    app.log.error(err);
    return reply.status(500).send({ error: message });
  });
}
