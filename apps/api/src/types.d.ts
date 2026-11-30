import type { PublicUser } from "@latchkey/shared";
declare global {
  namespace Express {
    interface Request { id: string; user?: PublicUser & { passwordHash?: never }; sessionToken?: string }
  }
}
export {};
