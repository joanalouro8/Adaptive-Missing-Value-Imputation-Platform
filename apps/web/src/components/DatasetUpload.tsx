import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, uploadDataset } from '../api/client';
import type { Dataset } from '../api/client';

interface Props {
    onUploaded: (dataset: Dataset) => void;
}

export function DatasetUpload({ onUploaded }: Props) {
    const [file, setFile] = useState<File | null>(null);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!file) return;

        setBusy(true);
        setError(null);
        try {
            const dataset = await uploadDataset(file, name.trim() || undefined);
            onUploaded(dataset);
            setFile(null);
            setName('');
            form.reset();
        } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Upload failed');
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="card">
            <h2>1. Upload a dataset</h2>
            <form onSubmit={handleSubmit}>
                <label>
                    CSV file
                    <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    />
                </label>
                <label>
                    Name (optional)
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="defaults to the file name" />
                </label>
                <button type="submit" disabled={!file || busy}>
                    {busy ? 'Uploading…' : 'Upload'}
                </button>
                {error && <p className="error">{error}</p>}
            </form>
        </section>
    );
}