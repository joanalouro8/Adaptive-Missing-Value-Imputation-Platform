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

export function SelectorTrainer({ refreshKey, report, onTrained }: Props) {
    const [meta, setMeta] = useState<MetaDataset | null>(null);
    const [excluded, setExcluded] = useState<string[]>([]);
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

    const available = (meta?.groups.targets ?? [])
        .filter((c) => c.startsWith('score_'))
        .map((c) => c.slice('score_'.length))
        .sort(byPreferredOrder);
    const chosen = available.filter((a) => !excluded.includes(a));

    const usableRows = (meta?.rows ?? []).filter((row) =>
        chosen.every((a) => typeof row[`score_${a}`] === 'number')
    );
    const usableDatasets = new Set(usableRows.map((row) => row.dataset_id)).size;

    async function handleTrain() {
        if (!meta) return;
        setBusy(true);
        setError(null);
        try {
            onTrained(await trainSelector(meta, chosen));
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
                A random forest classifier learns <em>meta-features → best imputer</em> from the meta-dataset.
                It runs in your browser with Python (Pyodide + scikit-learn), and it is tested on datasets it never saw
                during training.
            </p>

            {!meta ? (
                <p className="muted">{error ?? 'Loading meta-dataset…'}</p>
            ) : (
                <>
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
                        {usableDatasets === 1 ? '' : 's'} compared all of these and can be used for training.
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
                            <span className="muted"> ({report.n_rows_skipped} skipped: they did not compare every chosen imputer)</span>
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
                            <h3>Selector vs. fixed strategies ({evaluation.method})</h3>
                            <div className="table-wrap">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Strategy</th>
                                            <th title="RMSE of the chosen imputer divided by the RMSE of the best one, averaged over runs">
                                                RMSE relative to the best (1.00 = always best)
                                            </th>
                                            <th>Picked the winner</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {evaluation.strategies.map((s) => (
                                            <tr key={s.name} className={s.kind === 'selector' ? 'highlight' : undefined}>
                                                <td>{s.name}</td>
                                                <td>{s.mean_relative_rmse.toFixed(3)}</td>
                                                <td>{pct(s.best_rate)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p className="muted">
                                Classification accuracy {pct(evaluation.accuracy)} vs. {pct(evaluation.baseline_accuracy)}{' '}
                                for "always predict the most frequent winner". With few datasets these numbers are noisy:
                                more, and more varied, datasets make the comparison meaningful.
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
