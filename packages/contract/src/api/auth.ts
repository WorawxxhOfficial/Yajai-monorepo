/** Accounts and sessions (FR-AUTH-1…4, BRD 9.2). */
import { z } from 'zod';
import { UuidSchema } from '../primitives';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** Name of the session cookie (HttpOnly; Secure; SameSite=Lax; 30 days, FR-AUTH-3). */
export const SESSION_COOKIE = 'yajai_session';
export const SESSION_DAYS = 30;

/** Login lockout (FR-AUTH-1): 5 failures in 15 minutes lock the email for 15 minutes. */
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_LOCK_MINUTES = 15;

const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const RegisterBodySchema = z.object({
  email: EmailSchema,
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
  displayName: z.string().trim().min(1).max(60),
});
export type RegisterBody = z.infer<typeof RegisterBodySchema>;

export const LoginBodySchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(PASSWORD_MAX),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const MeSchema = z.object({
  id: UuidSchema,
  email: z.string().nullable(),
  displayName: z.string(),
  /** LINE private chat linked (FR-LINE-2) */
  lineLinked: z.boolean(),
  /** operator pages are open to this user (OPERATOR_EMAILS) */
  isOperator: z.boolean(),
});
export type Me = z.infer<typeof MeSchema>;

export const AuthConfigSchema = z.object({
  /** Google button is shown only when the server has GOOGLE_CLIENT_ID (FR-AUTH-2) */
  google: z.boolean(),
});
export type AuthConfig = z.infer<typeof AuthConfigSchema>;

/** Reset link created by another caregiver or sent over LINE (FR-AUTH-4). */
export const PasswordResetBodySchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
});
export type PasswordResetBody = z.infer<typeof PasswordResetBodySchema>;

export const PasswordResetRequestBodySchema = z.object({ email: EmailSchema });

/** Reset links last 1 hour and work once (FR-AUTH-4, BRD Q32). */
export const PASSWORD_RESET_MINUTES = 60;

/** A link made by another caregiver of the same team, to hand over in person or by chat. */
export const PasswordResetLinkSchema = z.object({ url: z.string(), expiresAt: z.string() });
export type PasswordResetLink = z.infer<typeof PasswordResetLinkSchema>;
