import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, createExperiment } from '../api/client';
import type { Dataset, Experiment, FieldError } from '../api/client';

interface Props {
    datasets: Dataset[];
    onCreated: (experiment: Experiment) => void;
}

function parseList(text: string): string[] {
    return text.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

export function ExperimentLauncher({ datasets, onCreated }: Props) {
    const [datasetId, setDatasetId] = useState('');
    const [rates, setRates] = useState('0.1, 0.2, 0.3, 0.4, 0.5');
    const [candidates, setCandidates] = useState('mean, median');
    const [seed, setSeed] = useState('42');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);

    const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

    const selectedDataset = datasetId || datasets[0]?.id || '';

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setBusy(true);
        setError(null);
        setFieldErrors([]);

        try {
            const { experiment } = await createExperiment(
                {
                    dataset_id: selectedDataset,
                    config: {
                        missingness: { mechanism: 'MCAR', rates: parseList(rates).map(Number) },
                        candidates: parseList(candidates),
                        seed: Number(seed),
                    },
                },
                idempotencyKey
            );
            onCreated(experiment);
            setIdempotencyKey(crypto.randomUUID());
        } catch (err) {
            if (err instanceof ApiError) {
                setError(err.message);
                setFieldErrors(err.details);
                if (err.status >= 400 && err.status < 500) {
                    setIdempotencyKey(crypto.randomUUID());
                }
            } else {
                setError('Could not create the experiment');
            }
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="card">
            <h2>2. Launch a tournament</h2>
            {datasets.length === 0 ? (
                <p className="muted">Upload a dataset first.</p>
            ) : (
                <form onSubmit={handleSubmit}>
                    <label>
                        Dataset
                        <select value={selectedDataset} onChange={(e) => setDatasetId(e.target.value)}>
                            {datasets.map((d) => (
                                <option key={d.id} value={d.id}>
                                    {d.name} ({d.num_rows} rows)
                                </option>
                            ))}
                        </select>
                    </label>
                    <label>
                        Missing rates (MCAR, comma-separated)
                        <input value={rates} onChange={(e) => setRates(e.target.value)} />
                    </label>
                    <label>
                        Candidate imputers (comma-separated)
                        <input value={candidates} onChange={(e) => setCandidates(e.target.value)} />
                    </label>
                    <label>
                        Seed
                        <input type="number" min={0} step={1} value={seed} onChange={(e) => setSeed(e.target.value)} />
                    </label>
                    <button type="submit" disabled={busy}>
                        {busy ? 'Launching…' : 'Launch'}
                    </button>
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