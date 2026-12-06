import { useState } from 'react';
import type { FormEvent } from 'react';
import { imputeWithSelector } from '../model/selector';
import type { ImputeResult, TrainReport } from '../model/selector';
import { useWorkerStatus } from '../model/useWorkerStatus';

interface Props {
    report: TrainReport | null;
}


function downloadCsv(csv: string, filename: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

export function ImputeDataset({ report }: Props) {
    const [file, setFile] = useState<File | null>(null);
    const [result, setResult] = useState<ImputeResult | null>(null);
    const [resultName, setResultName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const status = useWorkerStatus();

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!file) return;
        setBusy(true);
        setError(null);
        setResult(null);
        try {
            const text = await file.text();
            setResult(await imputeWithSelector(text));
            setResultName(file.name.replace(/\.csv$/i, '') + '_imputed.csv');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Imputation failed');
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="card">
            <h2>Impute a new dataset</h2>
            <p className="muted">
                Choose an incomplete CSV. The selector measures it, predicts the most suitable imputer and fills the
                missing numeric values with it. The file is processed entirely in your browser: it is not uploaded and it
                does not become part of the training data.
            </p>

            {!report ? (
                <p className="muted">Train the selector first (step 3).</p>
            ) : (
                <form onSubmit={handleSubmit}>
                    <label>
                        Incomplete CSV file
                        <input
                            type="file"
                            accept=".csv,text/csv"
                            onChange={(e) => {
                                setFile(e.target.files?.[0] ?? null);
                                setResult(null);
                                setError(null);
                            }}
                        />
                    </label>
                    <div className="toolbar">
                        <button type="submit" disabled={!file || busy}>
                            {busy ? 'Working…' : 'Choose imputer and impute'}
                        </button>
                        {busy && status && <span className="muted">{status}</span>}
                    </div>
                    {error && <p className="error">{error}</p>}
                </form>
            )}

            {result && (
                <div className="report">
                    <p className="verdict">
                        Selected imputer: <strong>{result.algorithm}</strong>{' '}
                    </p>
                    <p className="muted">
                        Predicted error of each imputer on this dataset, relative to the best one (1.00 = best; a longer bar
                        is better):
                    </p>
                    <ul className="bars">
                        {Object.entries(result.predicted_relative_error).map(([name, r]) => (
                            <li key={name}>
                                <span className="bar-label">{name}</span>
                                <span className="bar">
                                    <span style={{ width: `${(Math.min(...Object.values(result.predicted_relative_error)) / r) * 100}%` }} />
                                </span>
                                <span className="muted">{r.toFixed(2)}×</span>
                            </li>
                        ))}
                    </ul>
                    <p>
                        Filled <strong>{result.n_missing - result.n_still_missing}</strong> of {result.n_missing} missing
                        values in {result.numeric_columns.length} numeric columns ({result.n_rows} rows).
                        {result.n_still_missing > 0 && (
                            <span className="error"> {result.n_still_missing} remain: those columns had no observed value at all.</span>
                        )}
                        {result.skipped_columns.length > 0 && (
                            <span className="muted">
                                {' '}
                                Non-numeric columns were kept unchanged: {result.skipped_columns.join(', ')}.
                            </span>
                        )}
                    </p>
                    <button type="button" onClick={() => downloadCsv(result.csv, resultName)}>
                        Download {resultName}
                    </button>
                    <details>
                        <summary>Meta-features of this dataset</summary>
                        <table>
                            <tbody>
                                {Object.entries(result.metafeatures).map(([name, value]) => (
                                    <tr key={name}>
                                        <td className="feature">{name}</td>
                                        <td>{value.toFixed(4)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </details>
                </div>
            )}
        </section>
    );
}
