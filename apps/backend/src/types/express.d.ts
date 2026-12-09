/** Set by auth.middleware: the signed-in person and the account this request acts on. */
export interface AuthUser {
  id: string;
  email: string;
  /** Platform role, or the member's role in `accountId`. */
  role: string;
  isPlatformStaff: boolean;
  accountId: string | null;
  siteId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Per-request cache of the user's effective permission keys (require-permission.ts). */
      _effectivePermissions?: string[];
    }
  }
}
