/**
 * The one way to fail a request: throw `AppError(code, details)`. The error handler in `app.ts`
 * turns it into the contract shape `{ error: { code, message, details } }` (BRD 9.1).
 */
import { ERROR_INFO, type ErrorCode } from '@yajai/contract';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, details: Record<string, unknown> = {}, message = ERROR_INFO[code].message) {
    super(message);
    this.code = code;
    this.status = ERROR_INFO[code].status;
    this.details = details;
  }
}

