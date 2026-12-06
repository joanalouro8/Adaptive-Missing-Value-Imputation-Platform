import { Hono } from 'hono';
import { z } from 'zod';
import {
  ExperimentResultRow,
  ExperimentRow,
  ExperimentRunRow,
  JobQueueMessage,
} from '../types';
import { requireAdmin } from '../middleware/auth';

export const experimentRoutes = new Hono<{ Bindings: Env }>();

const registryKey = z.string().regex(/^[A-Za-z0-9_]+$/, 'Only letters, digits and underscores');

const TournamentConfigSchema = z.object({
  missingness: z.object({
    mechanism: registryKey,
    rates: z
      .array(z.number().gt(0).lt(1))
      .min(1)
      .max(20)
      .refine((rates) => new Set(rates).size === rates.length, 'Rates must be unique'),
  }),
  candidates: z
    .array(registryKey)
    .min(2, 'A tournament needs at least two candidates')
    .refine((c) => new Set(c).size === c.length, 'Candidates must be unique'),
  selection_metric: registryKey.default('NRMSE'),
  seed: z.number().int().nonnegative().default(42),
});

export type TournamentConfig = z.infer<typeof TournamentConfigSchema>;

const CreateExperimentSchema = z.object({
  dataset_id: z.string().min(1),
  experiment_type: z.literal('imputation_benchmark').default('imputation_benchmark'),
  config: TournamentConfigSchema,
});

// POST /experiments
experimentRoutes.post('/', requireAdmin, async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Request body is not valid JSON' }, 400);
  }
  const parsed = CreateExperimentSchema.safeParse(rawBody);

  if (!parsed.success) {
    return c.json(
      {
        error: 'Validation failed',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      400
    );
  }

  const { dataset_id, experiment_type, config } = parsed.data;
  const idempotencyKey = c.req.header('Idempotency-Key')?.trim() || null;

  if (idempotencyKey) {
    const existing = await findByIdempotencyKey(c.env, idempotencyKey);
    if (existing) {
      if (!isSameRequest(existing, dataset_id, experiment_type, config)) {
        return c.json(
          KEY_REUSED_ERROR,
          422
        );
      }

      if (existing.status === 'pending') {
        await enqueue(c.env, existing);
      }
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

  const createdRuns: Array<{ id: string; scenario: Record<string, unknown> }> = [];

  for (const rate of config.missingness.rates) {
    const runId = `run_${crypto.randomUUID()}`;
    const scenario = { mechanism: config.missingness.mechanism, rate, seed: config.seed };
    createdRuns.push({ id: runId, scenario });

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO experiment_runs
           (id, experiment_id, algorithm, params_json, status, scenario_json, selection_metric)
         VALUES (?, ?, 'tournament', '{}', 'pending', ?, ?)`
      ).bind(runId, experimentId, JSON.stringify(scenario), config.selection_metric)
    );
  }

  try {
    await c.env.DB.batch(statements);
  } catch (err) {
    const isKeyConflict =
      idempotencyKey !== null &&
      err instanceof Error &&
      err.message.includes('UNIQUE constraint failed: experiments.idempotency_key');

    if (isKeyConflict) {
      const winner = await findByIdempotencyKey(c.env, idempotencyKey);
      if (winner) {
        if (!isSameRequest(winner, dataset_id, experiment_type, config)) {
          return c.json(
            KEY_REUSED_ERROR,
            422
          );
        }
        return c.json({ experiment: winner, deduplicated: true }, 200);
      }
    }
    throw err;
  }

  await enqueue(c.env, { id: experimentId, dataset_id, experiment_type });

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
    `SELECT * FROM experiment_runs WHERE experiment_id = ? ORDER BY json_extract(scenario_json, '$.rate') ASC`
  )
    .bind(id)
    .all<ExperimentRunRow>();

  const { results: metrics } = await c.env.DB.prepare(
    `SELECT r.*
     FROM experiment_results r
     JOIN experiment_runs er ON r.run_id = er.id
     WHERE er.experiment_id = ?
     ORDER BY r.metric_value ASC`
  )
    .bind(id)
    .all<ExperimentResultRow>();

  const runsWithResults = runs.map((run) => {
    const results = metrics
      .filter((m) => m.run_id === run.id)
      .map((m) => ({ ...m, is_winner: m.is_winner === 1 }));

    let winner: string | null = null;
    const winningRow = results.find((r) => r.is_winner);
    if (winningRow !== undefined) {
      if (winningRow.algorithm !== null) {
        winner = winningRow.algorithm;
      }
    }

    const { params_json, scenario_json, metafeatures_json, ...rest } = run;
    return {
      ...rest,
      params: JSON.parse(params_json),
      scenario: JSON.parse(scenario_json),
      metafeatures: JSON.parse(metafeatures_json),
      winner,
      results,
    };
  });

  const { config_json, ...experimentRest } = experiment;
  return c.json({
    experiment: { ...experimentRest, config: JSON.parse(config_json) },
    runs: runsWithResults,
  });
});

async function findByIdempotencyKey(env: Env, key: string) {
  return env.DB.prepare('SELECT * FROM experiments WHERE idempotency_key = ?')
    .bind(key)
    .first<ExperimentRow>();
}

async function enqueue(env: Env, exp: Pick<ExperimentRow, 'id' | 'dataset_id' | 'experiment_type'>) {
  const message: JobQueueMessage = {
    experimentId: exp.id,
    datasetId: exp.dataset_id,
    experimentType: exp.experiment_type,
    enqueuedAt: new Date().toISOString(),
  };
  await env.JOBS_QUEUE.send(message);
}

function isSameRequest(
  existing: ExperimentRow,
  dataset_id: string,
  experiment_type: string,
  config: TournamentConfig
): boolean {
  return (
    existing.dataset_id === dataset_id &&
    existing.experiment_type === experiment_type &&
    existing.config_json === JSON.stringify(config)
  );
}

const KEY_REUSED_ERROR = { error: 'Idempotency-Key was already used for a different request' };