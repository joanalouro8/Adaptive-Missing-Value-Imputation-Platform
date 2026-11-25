import { Hono } from 'hono';
import { z } from 'zod';
import {
  ExperimentResultRow,
  ExperimentRow,
  ExperimentRunRow,
  JobQueueMessage,
} from '../types';

export const experimentRoutes = new Hono<{ Bindings: Env }>();

const CreateExperimentSchema = z.object({
  dataset_id: z.string().min(1),
  experiment_type: z.string().min(1).default('imputation_benchmark'),
  config: z.record(z.string(), z.unknown()).default({}),
  runs: z
    .array(
      z.object({
        algorithm: z.string().min(1),
        params: z.record(z.string(), z.unknown()).default({}),
      })
    )
    .min(1, 'At least one algorithm run is required'),
});

// POST /experiments
experimentRoutes.post('/', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = CreateExperimentSchema.safeParse(rawBody);

  if (!parsed.success) {
    return c.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      400
    );
  }

  const { dataset_id, experiment_type, config, runs } = parsed.data;
  const idempotencyKey = c.req.header('Idempotency-Key')?.trim() || null;

  if (idempotencyKey) {
    const existing = await c.env.DB.prepare(
      'SELECT * FROM experiments WHERE idempotency_key = ?'
    )
      .bind(idempotencyKey)
      .first<ExperimentRow>();

    if (existing) {
      return c.json({ experiment: existing, deduplicated: true }, 200);
    }
  }

  const dataset = await c.env.DB.prepare('SELECT id FROM datasets WHERE id = ?')
    .bind(dataset_id)
    .first();

  if (!dataset) {
    return c.json({ error: `Dataset '${dataset_id}' not found` }, 404);
  }

  const experimentId = `exp_${crypto.randomUUID()}`;

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO experiments (id, dataset_id, experiment_type, config_json, status, idempotency_key)
       VALUES (?, ?, ?, ?, 'pending', ?)`
    ).bind(
      experimentId,
      dataset_id,
      experiment_type,
      JSON.stringify(config),
      idempotencyKey
    ),
  ];

  const createdRuns: Array<{ id: string; algorithm: string; params: Record<string, unknown> }> = [];

  for (const run of runs) {
    const runId = `run_${crypto.randomUUID()}`;
    createdRuns.push({ id: runId, algorithm: run.algorithm, params: run.params });

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO experiment_runs (id, experiment_id, algorithm, params_json, status)
         VALUES (?, ?, ?, ?, 'pending')`
      ).bind(runId, experimentId, run.algorithm, JSON.stringify(run.params))
    );
  }

  await c.env.DB.batch(statements);

  const message: JobQueueMessage = {
    experimentId,
    datasetId: dataset_id,
    experimentType: experiment_type,
    enqueuedAt: new Date().toISOString(),
  };

  await c.env.JOBS_QUEUE.send(message);

  const experiment = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?')
    .bind(experimentId)
    .first<ExperimentRow>();

  return c.json({ experiment, runs: createdRuns }, 202);
});

// GET /experiments
experimentRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, d.name AS dataset_name
     FROM experiments e
     JOIN datasets d ON e.dataset_id = d.id
     ORDER BY e.created_at DESC`
  ).all();

  return c.json({ experiments: results, count: results.length });
});

// GET /experiments/:id 
experimentRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');

  const experiment = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?')
    .bind(id)
    .first<ExperimentRow>();

  if (!experiment) {
    return c.json({ error: `Experiment '${id}' not found` }, 404);
  }

  const { results: runs } = await c.env.DB.prepare(
    'SELECT * FROM experiment_runs WHERE experiment_id = ? ORDER BY created_at ASC'
  )
    .bind(id)
    .all<ExperimentRunRow>();

  const { results: metrics } = await c.env.DB.prepare(
    `SELECT r.*
     FROM experiment_results r
     JOIN experiment_runs er ON r.run_id = er.id
     WHERE er.experiment_id = ?`
  )
    .bind(id)
    .all<ExperimentResultRow>();

  const runsWithResults = runs.map((run) => ({
    ...run,
    params: JSON.parse(run.params_json),
    results: metrics.filter((m) => m.run_id === run.id),
  }));

  return c.json({
    experiment: {
      ...experiment,
      config: JSON.parse(experiment.config_json),
    },
    runs: runsWithResults,
  });
});