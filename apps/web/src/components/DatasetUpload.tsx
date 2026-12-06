import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, uploadDataset } from '../api/client';

interface Props {
    onUploaded: () => void;
}

export function DatasetUpload({ onUploaded }: Props) {
    const [files, setFiles] = useState<File[]>([]);
    const [name, setName] = useState('');
    const [progress, setProgress] = useState<string | null>(null);
    const [errors, setErrors] = useState<string[]>([]);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget; 
        if (files.length === 0) return;

        const failed: string[] = [];
        let uploaded = 0;
        for (const [i, file] of files.entries()) {
            setProgress(`Uploading ${i + 1} of ${files.length}: ${file.name}`);
            try {
                await uploadDataset(file, files.length === 1 ? name.trim() || undefined : undefined);
                uploaded++;
            } catch (err) {
                failed.push(`${file.name}: ${err instanceof ApiError ? err.message : 'upload failed'}`);
            }
        }

        setProgress(null);
        setErrors(failed);
        if (uploaded > 0) onUploaded();
        if (failed.length === 0) {
            setFiles([]);
            setName('');
            form.reset();
        }
    }

    return (
        <section className="card">
            <h2>Upload datasets</h2>
            <form onSubmit={handleSubmit}>
                <label>
                    CSV files (complete datasets: values are hidden on purpose during the benchmark)
                    <input
                        type="file"
                        accept=".csv,text/csv"
                        multiple
                        onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                    />
                </label>
                {files.length <= 1 && (
                    <label>
                        Name (optional)
                        <input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="defaults to the file name"
                        />
                    </label>
                )}
                <button type="submit" disabled={files.length === 0 || progress !== null}>
                    {progress ?? (files.length > 1 ? `Upload ${files.length} files` : 'Upload')}
                </button>
                {errors.length > 0 && (
                    <ul className="error">
                        {errors.map((e) => (
                            <li key={e}>{e}</li>
                        ))}
                    </ul>
                )}
            </form>
        </section>
    );
}
