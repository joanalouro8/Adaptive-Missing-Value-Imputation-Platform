import { useEffect, useState } from 'react';
import { ApiError, getExperiment } from '../api/client';
import type { ExperimentDetail as Detail, ExperimentStatus } from '../api/client';

interface Props {
    experimentId: string;
    onFinished: () => void;
}

const POLL_MS = 3000;
const FINAL: ExperimentStatus[] = ['completed', 'failed'];

export function ExperimentDetail({ experimentId, onFinished }: Props) {
    const [detail, setDetail] = useState<Detail | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        async function load() {
            try {
                const data = await getExperiment(experimentId);
                if (cancelled) return;
                setDetail(data);
                setError(null);

                if (FINAL.includes(data.experiment.status)) {
                    onFinished();
                } else {
                    timer = setTimeout(load, POLL_MS);
                }
            } catch (err) {
                if (cancelled) return;
                setError(err instanceof ApiError ? err.message : 'Failed to load experiment');
                timer = setTimeout(load, POLL_MS * 2);
            }
        }

        load();

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [experimentId, onFinished]);

    if (error && !detail) return <section className="card"><p className="error">{error}</p></section>;
    if (!detail) return <section className="card"><p className="muted">Loading…</p></section>;

    const { experiment, runs } = detail;
    const candidates = experiment.config.candidates;
    const featureNames = [...new Set(runs.flatMap((r) => Object.keys(r.metafeatures)))].sort();

    return (
        <section className="card">
            <h2>
                Experiment <code>{experiment.id}</code>{' '}
                <span className={`badge ${experiment.status}`}>{experiment.status}</span>
            </h2>
            <p className="muted">
                {experiment.config.missingness.mechanism} · metric {experiment.config.selection_metric} · seed{' '}
                {experiment.config.seed}
                {!FINAL.includes(experiment.status) && ' · refreshing every 3 s'}
            </p>
            {error && <p className="error">{error} (retrying)</p>}

            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Rate</th>
                            <th>Status</th>
                            <th>Winner</th>
                            {candidates.map((c) => (
                                <th key={c}>{c}</th>
                            ))}
                            {featureNames.map((f) => (
                                <th key={f} className="feature">{f}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {runs.map((run) => (
                            <tr key={run.id}>
                                <td>{run.scenario.rate}</td>
                                <td>
                                    <span className={`badge ${run.status}`}>{run.status}</span>
                                    {run.error_message && <div className="error small">{run.error_message}</div>}
                                </td>
                                <td><strong>{run.winner ?? '—'}</strong></td>
                                {candidates.map((c) => {
                                    const result = run.results.find((r) => r.algorithm === c);
                                    return (
                                        <td key={c} className={result?.is_winner ? 'winner' : undefined}>
                                            {result ? result.metric_value.toFixed(2) : '—'}
                                        </td>
                                    );
                                })}
                                {featureNames.map((f) => (
                                    <td key={f} className="feature">
                                        {run.metafeatures[f] !== undefined ? run.metafeatures[f].toFixed(3) : '—'}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}