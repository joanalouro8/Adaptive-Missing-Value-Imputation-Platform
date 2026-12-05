import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { healthRoutes } from './routes/health';
import { datasetRoutes } from './routes/datasets';
import { experimentRoutes } from './routes/experiments';
import { jobRoutes } from './routes/jobs';
import { handleJobQueueBatch } from './queue/consumer';
import { JobQueueMessage } from './types';
import { metaDatasetRoutes } from './routes/metaDataset';
import { requireAdmin } from './middleware/auth';

/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run `npm run dev` in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run `npm run deploy` to publish your worker
 *
 * Bind resources to your worker in `wrangler.jsonc`. After adding bindings, a type definition for the
 * `Env` object can be regenerated with `npm run cf-typegen`.
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
  })(c, next);
});

app.route('/health', healthRoutes);
app.get('/auth/check', requireAdmin, (c) => c.json({ ok: true }));
app.route('/datasets', datasetRoutes);
app.route('/experiments', experimentRoutes);
app.route('/jobs', jobRoutes);
app.route('/meta-dataset', metaDatasetRoutes);

app.notFound((c) => c.json({ error: 'Route not found' }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  console.error('Unhandled API error:', err);
  return c.json(
    {
      error: 'Internal server error',
      message: err.message,
    },
    500
  );
});

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<JobQueueMessage>, env: Env): Promise<void> {
    await handleJobQueueBatch(batch, env);
  },
};