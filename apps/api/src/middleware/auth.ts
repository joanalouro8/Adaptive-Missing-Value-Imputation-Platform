import type { MiddlewareHandler } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';

// Guards endpoints that create data or cost money (R2 storage, GitHub Actions minutes).
// Fails closed: if ADMIN_TOKEN was never configured, nobody gets in.
export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (!c.env.ADMIN_TOKEN) {
    return c.json({ error: 'Admin authentication is not configured' }, 500);
  }
  return bearerAuth<{ Bindings: Env }>({ token: c.env.ADMIN_TOKEN })(c, next);
};
