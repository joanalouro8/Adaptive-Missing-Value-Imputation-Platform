import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, createExperiment } from '../api/client';
import type { Dataset, Experiment, FieldError } from '../api/client';

interface Props {
    datasets: Dataset[];
    onLaunched: (experiments: Experiment[]) => void;
}

const MAX_EXPERIMENTS = 100;

function parseList(text: string): string[] {
    return text.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

export function ExperimentLauncher({ datasets, onLaunched }: Props) {
    const [selected, setSelected] = useState<string[]>([]);
    const [rates, setRates] = useState('0.1, 0.2, 0.3, 0.4, 0.5');
    const [candidates, setCandidates] = useState('mean, median, knn, iterative, missforest');
    const [seeds, setSeeds] = useState('42');
    const [metric, setMetric] = useState('NRMSE');
    const [progress, setProgress] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);

    const [batchKey, setBatchKey] = useState(() => crypto.randomUUID());

    function edit<T>(setter: (value: T) => void) {
        return (value: T) => {
            setter(value);
            setBatchKey(crypto.randomUUID());
        };
    }

    const seedList = parseList(seeds).map(Number);
    const total = selected.length * seedList.length;

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setError(null);
        setFieldErrors([]);

        const jobs = selected.flatMap((datasetId) => seedList.map((seed) => ({ datasetId, seed })));
        const created: Experiment[] = [];

        for (const [i, job] of jobs.entries()) {
            setProgress(`Launching ${i + 1} of ${jobs.length}…`);
            try {
                const { experiment } = await createExperiment(
                    {
                        dataset_id: job.datasetId,
                        config: {
                            missingness: { mechanism: 'MCAR', rates: parseList(rates).map(Number) },
                            candidates: parseList(candidates),
                            selection_metric: metric,
                            seed: job.seed,
                        },
                    },
                    `${batchKey}:${job.datasetId}:${job.seed}`
                );
                created.push(experiment);
            } catch (err) {
                const name = datasets.find((d) => d.id === job.datasetId)?.name ?? job.datasetId;
                if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
                    setError(`${name}, seed ${job.seed}: ${err.message}`);
                    setFieldErrors(err.details);
                    setBatchKey(crypto.randomUUID());
                } else {
                    setError(
                        `${name}, seed ${job.seed}: ${err instanceof Error ? err.message : 'failed'}. ` +
                            `${created.length} of ${jobs.length} launched. Click Launch again to continue (nothing is duplicated).`
                    );
                }
                break;
            }
        }

        setProgress(null);
        if (created.length > 0) onLaunched(created);
        if (created.length === jobs.length) {
            setSelected([]);
            setBatchKey(crypto.randomUUID());
        }
    }

    const allSelected = datasets.length > 0 && selected.length === datasets.length;

    return (
        <section className="card">
            <h2>Launch tournaments</h2>
            {datasets.length === 0 ? (
                <p className="muted">Upload a dataset first.</p>
            ) : (
                <form onSubmit={handleSubmit}>
                    <fieldset className="checks dataset-checks">
                        <legend>
                            Datasets{' '}
                            <button
                                type="button"
                                className="link"
                                onClick={() => edit(setSelected)(allSelected ? [] : datasets.map((d) => d.id))}
                            >
                                {allSelected ? 'select none' : 'select all'}
                            </button>
                        </legend>
                        {datasets.map((d) => (
                            <label key={d.id} className="inline">
                                <input
                                    type="checkbox"
                                    checked={selected.includes(d.id)}
                                    onChange={(e) =>
                                        edit(setSelected)(
                                            e.target.checked ? [...selected, d.id] : selected.filter((x) => x !== d.id)
                                        )
                                    }
                                />
                                {d.name} <span className="muted">({d.num_rows} rows)</span>
                            </label>
                        ))}
                    </fieldset>
                    <label>
                        Missing rates (MCAR, comma-separated)
                        <input value={rates} onChange={(e) => edit(setRates)(e.target.value)} />
                    </label>
                    <label>
                        Candidate imputers (comma-separated)
                        <input value={candidates} onChange={(e) => edit(setCandidates)(e.target.value)} />
                    </label>
                    <label>
                        Selection metric (lower is better)
                        <select value={metric} onChange={(e) => edit(setMetric)(e.target.value)}>
                            <option value="NRMSE">NRMSE: RMSE per column ÷ column std, averaged (scale-free)</option>
                            <option value="RMSE">RMSE: in the data's own units</option>
                        </select>
                    </label>
                    <label>
                        Seeds (comma-separated: each seed hides different cells)
                        <input value={seeds} onChange={(e) => edit(setSeeds)(e.target.value)} />
                    </label>
                    <button
                        type="submit"
                        disabled={progress !== null || total === 0 || total > MAX_EXPERIMENTS}
                    >
                        {progress ?? `Launch ${total} experiment${total === 1 ? '' : 's'}`}
                    </button>
                    {total > MAX_EXPERIMENTS && (
                        <p className="error small">At most {MAX_EXPERIMENTS} experiments per batch.</p>
                    )}
                    {error && (
                        <div className="error">
                            <p>{error}</p>
                            {fieldErrors.length > 0 && (
                                <ul>
                                    {fieldErrors.map((f) => (
                                        <li key={f.path + f.message}>
                                            <code>{f.path || '(body)'}</code>: {f.message}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                </form>
            )}
        </section>
    );
}
