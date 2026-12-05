import { useCallback, useEffect, useState } from 'react';
import { ApiError, getAdminToken, listDatasets, listExperiments } from './api/client';
import type { Dataset, ExperimentListItem } from './api/client';
import { DatasetUpload } from './components/DatasetUpload';
import { ExperimentLauncher } from './components/ExperimentLauncher';
import { ExperimentDetail } from './components/ExperimentDetail';
import { MetaDatasetTable } from './components/MetaDatasetTable';
import { AdminLogin } from './components/AdminLogin';

export default function App() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [experiments, setExperiments] = useState<ExperimentListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [metaRefreshKey, setMetaRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(() => getAdminToken() !== null);

  const refreshLists = useCallback(async () => {
    try {
      const [ds, exps] = await Promise.all([listDatasets(), listExperiments()]);
      setDatasets(ds);
      setExperiments(exps);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load data');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listDatasets(), listExperiments()])
      .then(([ds, exps]) => {
        if (cancelled) return;
        setDatasets(ds);
        setExperiments(exps);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load data');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFinished = useCallback(() => {
    refreshLists();
    setMetaRefreshKey((k) => k + 1);
  }, [refreshLists]);

  return (
    <main>
      <header className="toolbar">
        <div>
          <h1>Adaptive</h1>
          <p className="muted">Missing-value imputation tournaments and meta-learning dataset</p>
        </div>
        <AdminLogin unlocked={unlocked} onChange={setUnlocked} />
      </header>
      {error && <p className="error">{error}</p>}

      {unlocked ? (
        <div className="grid">
          <DatasetUpload onUploaded={() => refreshLists()} />
          <ExperimentLauncher
            datasets={datasets}
            onCreated={(exp) => {
              setSelectedId(exp.id);
              refreshLists();
            }}
          />
        </div>
      ) : (
        <p className="card muted">
          Read-only mode. Enter the admin token to upload datasets and launch tournaments.
        </p>
      )}

      <section className="card">
        <h2>Experiments</h2>
        {experiments.length === 0 ? (
          <p className="muted">No experiments yet.</p>
        ) : (
          <ul className="experiment-list">
            {experiments.map((exp) => (
              <li key={exp.id}>
                <button
                  type="button"
                  className={exp.id === selectedId ? 'link selected' : 'link'}
                  onClick={() => setSelectedId(exp.id)}
                >
                  <span className={`badge ${exp.status}`}>{exp.status}</span> {exp.dataset_name}{' '}
                  <span className="muted">{exp.created_at}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selectedId && (
        <ExperimentDetail key={selectedId} experimentId={selectedId} onFinished={handleFinished} />
      )}

      <MetaDatasetTable refreshKey={metaRefreshKey} />
    </main>
  );
}