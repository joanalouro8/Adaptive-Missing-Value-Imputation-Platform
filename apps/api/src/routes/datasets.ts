import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { DatasetRow } from '../types';
import { requireAdmin } from '../middleware/auth';

export const datasetRoutes = new Hono<{ Bindings: Env }>();


// POST /datasets
datasetRoutes.post(
  '/',
  requireAdmin,
  bodyLimit({
    maxSize: 50 * 1024 * 1024, 
    onError: (c) => c.json({ error: 'File exceeds 50 MiB limit' }, 413),
  }),
  async (c) => {
    const body = await c.req.parseBody();
    const file = body['file'];
    const customName = typeof body['name'] === 'string' ? body['name'].trim() : '';

    if (!(file instanceof File)) {
      return c.json({ error: 'Missing required multipart field: file' }, 400);
    }

    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      return c.json({ error: 'Only CSV files are supported' }, 400);
    }

    const id = `ds_${crypto.randomUUID()}`;
    const r2Key = `datasets/${id}.csv`;
    const datasetName = customName || file.name;

    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const numRows = lines.length > 1 ? lines.length - 1 : 0;
    const numFeatures = lines.length > 0 ? lines[0].split(',').length : 0;

    // Store csv in R2
    await c.env.DATASETS_BUCKET.put(r2Key, text, {
      httpMetadata: { contentType: 'text/csv' },
      customMetadata: { datasetId: id, originalFilename: file.name },
    });

    try {
      await c.env.DB.prepare(
        `INSERT INTO datasets (id, name, r2_key, num_rows, num_features)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(id, datasetName, r2Key, numRows, numFeatures)
        .run();
    } catch (dbErr) {
      await c.env.DATASETS_BUCKET.delete(r2Key);
      throw dbErr;
    }

    const created = await c.env.DB.prepare('SELECT * FROM datasets WHERE id = ?')
      .bind(id)
      .first<DatasetRow>();

    return c.json({ dataset: created }, 201);
  }
);

// GET /datasets 
datasetRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM datasets ORDER BY created_at DESC'
  ).all<DatasetRow>();

  return c.json({ datasets: results, count: results.length });
});

// GET /datasets/:id
datasetRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');

  const dataset = await c.env.DB.prepare('SELECT * FROM datasets WHERE id = ?')
    .bind(id)
    .first<DatasetRow>();

  if (!dataset) {
    return c.json({ error: `Dataset '${id}' not found` }, 404);
  }

  // If ?download=true can fetch the raw CSV
  if (c.req.query('download') === 'true') {
    const object = await c.env.DATASETS_BUCKET.get(dataset.r2_key);
    if (!object) {
      return c.json({ error: 'Dataset file missing from object storage' }, 404);
    }

    return new Response(object.body, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${dataset.name}"`,
      },
    });
  }

  return c.json({ dataset });
});