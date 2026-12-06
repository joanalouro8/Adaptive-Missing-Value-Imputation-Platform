import { useEffect, useState } from 'react';
import { ApiError, getMetaDataset } from '../api/client';
import type { MetaDataset } from '../api/client';
import { trainSelector } from '../model/selector';
import type { TrainReport } from '../model/selector';
import { useWorkerStatus } from '../model/useWorkerStatus';

interface Props {
    refreshKey: number;
    report: TrainReport | null;
    onTrained: (report: TrainReport) => void;
}

const PREFERRED_ORDER = ['mean', 'median', 'knn', 'iterative', 'missforest'];

function byPreferredOrder(a: string, b: string): number {
    const ia = PREFERRED_ORDER.indexOf(a);
    const ib = PREFERRED_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const plural = (n: number, word: string) => (n === 1 ? word : `${word}s`);

export function SelectorTrainer({ refreshKey, report, onTrained }: Props) {
    const [meta, setMeta] = useState<MetaDataset | null>(null);
    const [excluded, setExcluded] = useState<string[]>([]);
    const [metricChoice, setMetricChoice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const status = useWorkerStatus();

    useEffect(() => {
        let cancelled = false;
        getMetaDataset()
            .then((m) => {
                if (!cancelled) setMeta(m);
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load the meta-dataset');
            });
        return () => {
            cancelled = true;
        };
    }, [refreshKey]);

    // Scores of different metrics can't be compared, so the selector trains on one metric.
    const metrics = [...new Set((meta?.rows ?? []).map((row) => String(row.selection_metric)))].sort();
    const metric =
        metricChoice && metrics.includes(metricChoice)
            ? metricChoice
            : metrics.includes('NRMSE')
              ? 'NRMSE'
              : (metrics[0] ?? '');
    const metricRows = (meta?.rows ?? []).filter((row) => row.selection_metric === metric);

    const available = [
        ...new Set(
            metricRows.flatMap((row) =>
                Object.keys(row)
                    .filter((k) => k.startsWith('score_') && typeof row[k] === 'number')
                    .map((k) => k.slice('score_'.length))
            )
        ),
    ].sort(byPreferredOrder);
    const chosen = available.filter((a) => !excluded.includes(a));

    const usableRows = metricRows.filter((row) =>
        chosen.every((a) => typeof row[`score_${a}`] === 'number')
    );
    const usableDatasets = new Set(usableRows.map((row) => row.dataset_id)).size;

    async function handleTrain() {
        if (!meta) return;
        setBusy(true);
        setError(null);
        try {
            onTrained(await trainSelector(meta, chosen, metric));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Training failed');
        } finally {
            setBusy(false);
        }
    }

    const evaluation = report?.evaluation ?? null;
    const maxImportance = Math.max(...(report?.feature_importance.map((f) => f.importance) ?? [1]));

    return (
        <section className="card">
            <h2>Imputer selector</h2>
            <p className="muted">
                A model learns to predict each imputer's error from the meta-features and picks the one with the
                lowest prediction. It runs in your browser with Python.
            </p>

            {!meta ? (
                <p className="muted">{error ?? 'Loading meta-dataset…'}</p>
            ) : (
                <>
                    {metrics.length > 1 && (
                        <label>
                            Metric used to decide the best imputer
                            <select value={metric} onChange={(e) => setMetricChoice(e.target.value)}>
                                {metrics.map((m) => (
                                    <option key={m} value={m}>
                                        {m}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <fieldset className="checks">
                        <legend>Imputers the selector can choose from</legend>
                        {available.length === 0 && <span className="muted">No completed tournaments yet.</span>}
                        {available.map((a) => (
                            <label key={a} className="inline">
                                <input
                                    type="checkbox"
                                    checked={!excluded.includes(a)}
                                    onChange={(e) =>
                                        setExcluded((prev) =>
                                            e.target.checked ? prev.filter((x) => x !== a) : [...prev, a]
                                        )
                                    }
                                />
                                {a}
                            </label>
                        ))}
                    </fieldset>
                    <p className="muted">
                        {usableRows.length} of {meta.rows.length} runs from {usableDatasets} dataset
                        {usableDatasets === 1 ? '' : 's'} were scored with {metric || 'a metric'} and compared all of these
                        imputers, so they can be used for training.
                    </p>
                    <div className="toolbar">
                        <button type="button" onClick={handleTrain} disabled={busy || chosen.length < 2}>
                            {busy ? 'Training…' : report ? 'Retrain' : 'Train selector'}
                        </button>
                        {busy && status && <span className="muted">{status}</span>}
                    </div>
                </>
            )}
            {meta && error && <p className="error">{error}</p>}

            {report && (
                <div className="report">
                    <p>
                        Trained on <strong>{report.n_rows}</strong> runs from <strong>{report.n_datasets}</strong>{' '}
                        datasets
                        {report.n_rows_skipped > 0 && (
                            <span className="muted"> ({report.n_rows_skipped} skipped: another metric, or not every chosen imputer was compared)</span>
                        )}
                        . Winners:{' '}
                        {Object.entries(report.winner_counts).map(([a, n]) => (
                            <span key={a} className="badge">
                                {a} × {n}
                            </span>
                        ))}
                    </p>

                    {evaluation ? (
                        <>
                            <h3>Selector vs. fixed strategies on held-out datasets</h3>
                            <p>
                                {evaluation.n_repeats} random splits by dataset: each time the selector trains on{' '}
                                <strong>{evaluation.n_train_datasets}</strong> {plural(evaluation.n_train_datasets, 'dataset')}{' '}
                                and is tested on <strong>{evaluation.n_test_datasets}</strong> other{' '}
                                {plural(evaluation.n_test_datasets, 'dataset')} it never saw. Results are the mean ± standard
                                deviation over the splits.
                            </p>
                            <div className="table-wrap">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Strategy</th>
                                            <th title="Error of the chosen imputer divided by the error of the best one, averaged over runs">
                                                {report.metric} relative to the best (1.00 = always best)
                                            </th>
                                            <th>Picked the winner</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {evaluation.strategies.map((s) => (
                                            <tr key={s.name} className={s.kind === 'selector' ? 'highlight' : undefined}>
                                                <td>{s.name}</td>
                                                <td>
                                                    {s.mean_relative_error.toFixed(3)}{' '}
                                                    <span className="muted">± {s.std_relative_error.toFixed(3)}</span>
                                                </td>
                                                <td>{pct(s.best_rate)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p>
                                The selector beat the best fixed strategy (always {evaluation.best_fixed}) in{' '}
                                <strong>
                                    {evaluation.splits_selector_beats_best_fixed} of {evaluation.n_repeats}
                                </strong>{' '}
                                splits.
                            </p>
                            <p className="muted">
                                It picked the exact winner {pct(evaluation.accuracy)} ± {pct(evaluation.accuracy_std)} of the
                                time, vs. {pct(evaluation.baseline_accuracy)} ± {pct(evaluation.baseline_accuracy_std)} for
                                "always the most frequent winner". The first column matters more: when two imputers are almost
                                tied, picking the "wrong" one costs almost nothing. The selector used in step 4 is then
                                retrained on all datasets.
                            </p>
                        </>
                    ) : (
                        <p className="muted">
                            An honest evaluation needs at least 2 different datasets (the model must be tested on a dataset
                            it did not train on).
                        </p>
                    )}

                    <h3>Which characteristics matter</h3>
                    <ul className="bars">
                        {report.feature_importance.map((f) => (
                            <li key={f.feature}>
                                <span className="bar-label">{f.feature}</span>
                                <span className="bar">
                                    <span style={{ width: `${(f.importance / maxImportance) * 100}%` }} />
                                </span>
                                <span className="muted">{f.importance.toFixed(3)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
