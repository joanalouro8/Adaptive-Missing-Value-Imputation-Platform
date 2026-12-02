import { Hono } from 'hono';
import { ExperimentResultRow, ExperimentRunRow } from '../types';


export const metaDatasetRoutes = new Hono<{ Bindings: Env }>();


type ScoreJoinRow =
    Pick<ExperimentRunRow, 'experiment_id' | 'scenario_json' | 'metafeatures_json' | 'selection_metric'> &
    Pick<ExperimentResultRow, 'run_id' | 'algorithm' | 'metric_value' | 'is_winner'> & {
        dataset_id: string;
        dataset_name: string;
    };

type MetaRow = Record<string, string | number | null>;

// GET /meta-dataset -> JSON
// GET /meta-dataset?format=csv -> CSV file
metaDatasetRoutes.get('/', async (c) => {
    const format = c.req.query('format') ?? 'json';
    if (format !== 'json' && format !== 'csv') {
        return c.json({ error: "format must be 'json' or 'csv'" }, 400);
    }

    const { results } = await c.env.DB.prepare(
        `SELECT er.id AS run_id,
        er.experiment_id,
        e.dataset_id,
        d.name AS dataset_name,
        er.scenario_json,
        er.metafeatures_json,
        er.selection_metric,
        r.algorithm,
        r.metric_value,
        r.is_winner

        FROM experiment_runs er
        JOIN experiments e ON e.id = er.experiment_id
        JOIN datasets d ON d.id = e.dataset_id
        JOIN experiment_results r ON r.run_id = er.id
        WHERE er.status = 'completed'
        AND r.metric_name = er.selection_metric
        ORDER BY er.experiment_id, json_extract(er.scenario_json, '$.rate'), r.algorithm`
    ).all<ScoreJoinRow>();

    const rowsByRun = new Map<string, MetaRow>();

    for (const r of results) {
        let row = rowsByRun.get(r.run_id);

        if (!row) {
            const scenario = JSON.parse(r.scenario_json) as Record<string, unknown>;
            const metafeatures = JSON.parse(r.metafeatures_json) as Record<string, number>;

            row = {
                experiment_id: r.experiment_id,
                run_id: r.run_id,
                dataset_id: r.dataset_id,
                dataset_name: r.dataset_name,
                mechanism: String(scenario.mechanism ?? ''),
                missing_rate_target: Number(scenario.rate),
                seed: Number(scenario.seed),
                selection_metric: r.selection_metric,
                best_algorithm: null,
            };
            for (const [name, value] of Object.entries(metafeatures)) {
                row[`mf_${name}`] = value;
            }
            rowsByRun.set(r.run_id, row);
        }

        row[`score_${r.algorithm}`] = r.metric_value;
        if (r.is_winner === 1) {
            row.best_algorithm = r.algorithm;
        }
    }

    const rows = [...rowsByRun.values()].filter((row) => row.best_algorithm !== null);
    const groups = buildColumns(rows);
    const columns = [...groups.identity, ...groups.features, ...groups.targets];

    if (format === 'csv') {
        const lines = [
            columns.join(','),
            ...rows.map((row) => columns.map((col) => toCsvCell(row[col])).join(',')),
        ];
        return new Response(lines.join('\n') + '\n', {
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': 'attachment; filename="meta-dataset.csv"',
            },
        });
    }

    return c.json({ columns, groups, rows, count: rows.length });
});

function buildColumns(rows: MetaRow[]): { identity: string[]; features: string[]; targets: string[] } {
    const fixed = [
        'experiment_id',
        'run_id',
        'dataset_id',
        'dataset_name',
        'mechanism',
        'missing_rate_target',
        'seed',
        'selection_metric',
    ];

    const allKeys = new Set<string>();
    for (const row of rows) {
        for (const key of Object.keys(row)) allKeys.add(key);
    }

    const metafeatures = [...allKeys].filter((k) => k.startsWith('mf_')).sort();
    const scores = [...allKeys].filter((k) => k.startsWith('score_')).sort();

    return {
        identity: fixed,
        features: metafeatures,
        targets: ['best_algorithm', ...scores],
    };
}

function toCsvCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    const text = String(value);
    if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
}