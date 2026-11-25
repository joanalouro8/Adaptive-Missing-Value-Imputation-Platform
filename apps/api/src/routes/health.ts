import { Hono } from 'hono';

export const healthRoutes = new Hono<{ Bindings: Env }>();

// GET /health
healthRoutes.get('/', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first();
    return c.json({
      status: 'ok',
      service: 'adaptive-api',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json(
      {
        status: 'degraded',
        service: 'adaptive-api',
        database: 'disconnected',
        error: err instanceof Error ? err.message : 'Unknown DB error',
      },
      503
    );
  }
});