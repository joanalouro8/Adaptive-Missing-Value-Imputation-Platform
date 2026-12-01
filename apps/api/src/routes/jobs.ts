import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { DatasetRow, ExperimentRow, ExperimentRunRow } from '../types';

export const jobRoutes = new Hono<{ Bindings: Env }>();

jobRoutes.use('*', async (c, next) => {
    if (!c.env.RUNNER_SECRET) {
        return c.json({ error: 'Runner authentication is not configured' }, 500);
    }
    return bearerAuth<{ Bindings: Env }>({ token: c.env.RUNNER_SECRET })(c, next);
});

// POST /jobs/claim
jobRoutes.post('/claim', async (c) => {
    const experiment = await c.env.DB.prepare(
        `UPDATE experiments
        SET status = 'running', updated_at = datetime('now')
        WHERE id = (
            SELECT id FROM experiments
            WHERE status = 'queued'
            ORDER BY created_at ASC, id ASC
            LIMIT 1
        )
        AND status = 'queued'
        RETURNING *`
    ).first<ExperimentRow>();

    if (!experiment) {
        return c.json({ job: null });
    }

    await c.env.DB.prepare(
        `UPDATE experiment_runs SET status = 'running'
        WHERE experiment_id = ? AND status = 'pending'`
    ).bind(experiment.id)
    .run();

    const dataset = await c.env.DB.prepare('SELECT * FROM datasets WHERE id = ?')
    .bind(experiment.dataset_id)
    .first<DatasetRow>();

    const { results: runs } = await c.env.DB.prepare(
        `SELECT * FROM experiment_runs WHERE experiment_id = ?
        ORDER BY json_extract(scenario_json, '$.rate') ASC`
    ).bind(experiment.id)
    .all<ExperimentRunRow>();

    const { config_json, ...experimentRest } = experiment;

    return c.json({
        job: {
            experiment: { ...experimentRest, config: JSON.parse(config_json) },
            dataset,
            runs: runs.map((run) => ({
                id: run.id,
                scenario: JSON.parse(run.scenario_json),
                selection_metric: run.selection_metric,
            })),
        },
    });
});


// POST /jobs/:expId/runs/:runId/artifact
jobRoutes.post(
    '/:expId/runs/:runId/artifact',
    bodyLimit({
        maxSize: 50 * 1024 * 1024,
        onError: (c) => c.json({ error: 'Artifact exceeds 50 MiB limit' }, 413),
    }),
    async (c) => {
        const { expId, runId } = c.req.param();

        const run = await c.env.DB.prepare(
            `SELECT er.id, e.status AS experiment_status
            FROM experiment_runs er
            JOIN experiments e ON e.id = er.experiment_id
            WHERE er.id = ? AND er.experiment_id = ?`
        )
        .bind(runId, expId)
        .first<{ id: string; experiment_status: string }>();

        if (!run) {
            return c.json({ error: `Run '${runId}' not found in experiment '${expId}'` }, 404);
        }
        if (run.experiment_status !== 'running') {
            return c.json({ error: `Experiment is '${run.experiment_status}', not 'running'` }, 409);
        }

        const csv = await c.req.text();
        if (csv.trim().length === 0) {
            return c.json({ error: 'Artifact body is empty' }, 400);
        }

        const r2Key = `imputed/${expId}/${runId}.csv`;
        await c.env.DATASETS_BUCKET.put(r2Key, csv, {
            httpMetadata: { contentType: 'text/csv' },
            customMetadata: { experimentId: expId, runId },
        });

        await c.env.DB.prepare('UPDATE experiment_runs SET imputed_r2_key = ? WHERE id = ?')
        .bind(r2Key, runId)
        .run();

        return c.json({ imputed_r2_key: r2Key }, 201);
    }
);


const ScoreSchema = z.object({
    algorithm: z.string().min(1),
    metric_name: z.string().min(1),
    metric_value: z.number(),
    is_winner: z.boolean(),
});

const RunReportSchema = z
    .object({
        run_id: z.string().min(1),
        status: z.enum(['completed', 'failed']),
        execution_time_ms: z.number().int().nonnegative(),
        error_message: z.string().max(2000).optional(),
        metafeatures: z.record(z.string(), z.number()).default({}),
        scores: z.array(ScoreSchema).default([]),
    })
    .refine(
        (r) =>
            r.status === 'failed' ||
            (r.scores.length > 0 && r.scores.filter((s) => s.is_winner).length === 1),
        { message: 'A completed run needs scores and exactly one winner', path: ['scores'] }
    );

const CompleteJobSchema = z.object({
    status: z.enum(['completed', 'failed']),
    runs: z.array(RunReportSchema).min(1),
});


// POST /jobs/:expId/complete
jobRoutes.post('/:expId/complete', async (c) => {
    const expId = c.req.param('expId');

    let rawBody: unknown;
    try {
        rawBody = await c.req.json();
    } catch {
        return c.json({ error: 'Request body is not valid JSON' }, 400);
    }

    const parsed = CompleteJobSchema.safeParse(rawBody);
    if (!parsed.success) {
        return c.json(
            {
                error: 'Validation failed',
                details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
            },
            400
        );
    }
    const report = parsed.data;

    const experiment = await c.env.DB.prepare('SELECT id, status FROM experiments WHERE id = ?')
    .bind(expId)
    .first<{ id: string; status: string }>();

    if (!experiment) {
        return c.json({ error: `Experiment '${expId}' not found` }, 404);
    }
    if (experiment.status === 'completed' || experiment.status === 'failed') {
        return c.json({ ok: true, already_finalized: true, status: experiment.status });
    }
    if (experiment.status !== 'running') {
        return c.json({ error: `Experiment is '${experiment.status}', it was never claimed` }, 409);
    }

    const { results: ownRuns } = await c.env.DB.prepare(
        'SELECT id FROM experiment_runs WHERE experiment_id = ?'
    )
    .bind(expId)
    .all<{ id: string }>();

    const ownRunIds = new Set(ownRuns.map((r) => r.id));

    const unknown = report.runs.filter((r) => !ownRunIds.has(r.run_id)).map((r) => r.run_id);
    if (unknown.length > 0) {
        return c.json({ error: 'Runs do not belong to this experiment', run_ids: unknown }, 400);
    }

    const statements: D1PreparedStatement[] = [];

    for (const run of report.runs) {
        statements.push(
            c.env.DB.prepare(
                `UPDATE experiment_runs
                SET status = ?, execution_time_ms = ?, error_message = ?, metafeatures_json = ?
                WHERE id = ? AND experiment_id = ?`
            ).bind(
                run.status,
                run.execution_time_ms,
                run.error_message ?? null,
                JSON.stringify(run.metafeatures),
                run.run_id,
                expId
            )
        );

        for (const score of run.scores) {
            statements.push(
                c.env.DB.prepare(
                    `INSERT INTO experiment_results (id, run_id, algorithm, metric_name, metric_value, is_winner)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT DO NOTHING`
                ).bind(
                    `res_${crypto.randomUUID()}`,
                    run.run_id,
                    score.algorithm,
                    score.metric_name,
                    score.metric_value,
                    score.is_winner ? 1 : 0
                )
            );
        }
    }

    statements.push(
        c.env.DB.prepare(
            `UPDATE experiments SET status = ?, updated_at = datetime('now')
            WHERE id = ? AND status = 'running'`
        ).bind(report.status, expId)
    );

    await c.env.DB.batch(statements);

    return c.json({ ok: true, status: report.status });
});