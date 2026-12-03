import { useEffect, useState } from 'react';
import { ApiError, getMetaDataset, metaDatasetCsvUrl } from '../api/client';
import type { MetaCell, MetaDataset } from '../api/client';

interface Props {
    refreshKey: number;
}

function formatCell(value: MetaCell | undefined): string {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(3);
    return value;
}

export function MetaDatasetTable({ refreshKey }: Props) {
    const [data, setData] = useState<MetaDataset | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showIdentity, setShowIdentity] = useState(false);

    useEffect(() => {
        let cancelled = false;
        getMetaDataset()
            .then((d) => {
                if (!cancelled) {
                    setData(d);
                    setError(null);
                }
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load meta-dataset');
            });
        return () => {
            cancelled = true;
        };
    }, [refreshKey]);

    if (error) return <section className="card"><p className="error">{error}</p></section>;
    if (!data) return <section className="card"><p className="muted">Loading meta-dataset…</p></section>;

    const roleOf = (col: string) =>
        data.groups.features.includes(col) ? 'feature' : data.groups.targets.includes(col) ? 'target' : 'identity';

    const visible = data.columns.filter((col) => showIdentity || roleOf(col) !== 'identity');

    return (
        <section className="card">
            <h2>Meta-dataset <span className="muted">({data.count} rows)</span></h2>
            <div className="toolbar">
                <label className="inline">
                    <input type="checkbox" checked={showIdentity} onChange={(e) => setShowIdentity(e.target.checked)} />
                    Show identity columns
                </label>
                <a className="button" href={metaDatasetCsvUrl()}>Download CSV</a>
            </div>
            <p className="legend">
                <span className="feature">X: features</span> <span className="target">y: targets</span>
            </p>

            {data.count === 0 ? (
                <p className="muted">No completed scenarios yet.</p>
            ) : (
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                {visible.map((col) => (
                                    <th key={col} className={roleOf(col)}>{col}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {data.rows.map((row) => (
                                <tr key={String(row.run_id)}>
                                    {visible.map((col) => (
                                        <td key={col} className={roleOf(col)}>{formatCell(row[col])}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}