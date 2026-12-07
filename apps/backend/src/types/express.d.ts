export interface AuthUser {
  id: string;
  email?: string;
  role: string;
  accountId?: string | null;
  isAdmin?: boolean;
  canUseApp?: boolean;
  [key: string]: unknown;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by auth.middleware once the bearer token is verified. */
      user?: AuthUser;
      /** Per-request cache of the user's effective permission keys (require-permission.ts). */
      _effectivePermissions?: string[];
    }
  }
}
