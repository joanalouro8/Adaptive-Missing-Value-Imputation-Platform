import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getAdminToken, listDatasets, listExperiments } from './api/client';
import type { Dataset, ExperimentListItem } from './api/client';
import type { TrainReport } from './model/selector';
import { AdminLogin } from './components/AdminLogin';
import { DatasetUpload } from './components/DatasetUpload';
import { ExperimentDetail } from './components/ExperimentDetail';
import { ExperimentLauncher } from './components/ExperimentLauncher';
import { ImputeDataset } from './components/ImputeDataset';
import { MetaDatasetTable } from './components/MetaDatasetTable';
import { ProjectIntro } from './components/ProjectIntro';
import { SelectorTrainer } from './components/SelectorTrainer';

const FINAL = ['completed', 'failed'];
const LIST_REFRESH_MS = 5000;

const countCompleted = (exps: ExperimentListItem[]) => exps.filter((e) => e.status === 'completed').length;

export default function App() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [experiments, setExperiments] = useState<ExperimentListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [metaRefreshKey, setMetaRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(() => getAdminToken() !== null);
  const [report, setReport] = useState<TrainReport | null>(null);
  const completedCount = useRef<number | null>(null);

  const applyLists = useCallback((ds: Dataset[], exps: ExperimentListItem[]) => {
    setDatasets(ds);
    setExperiments(exps);
    setError(null);
    // A newly completed experiment adds rows to the meta-dataset: reload those views.
    const done = countCompleted(exps);
    if (completedCount.current !== null && done !== completedCount.current) {
      setMetaRefreshKey((k) => k + 1);
    }
    completedCount.current = done;
  }, []);

  const refreshLists = useCallback(async () => {
    try {
      const [ds, exps] = await Promise.all([listDatasets(), listExperiments()]);
      applyLists(ds, exps);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load data');
    }
  }, [applyLists]);

  // First load.
  useEffect(() => {
    let cancelled = false;
    Promise.all([listDatasets(), listExperiments()])
      .then(([ds, exps]) => {
        if (!cancelled) applyLists(ds, exps);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load data');
      });
    return () => {
      cancelled = true;
    };
  }, [applyLists]);

  // While any experiment is still queued/running, refresh the list every few seconds.
  const hasActive = experiments.some((e) => !FINAL.includes(e.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = setTimeout(refreshLists, LIST_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [experiments, hasActive, refreshLists]);

  const handleFinished = useCallback(() => {
    refreshLists();
  }, [refreshLists]);

  const statusCounts = experiments.reduce<Record<string, number>>((acc, e) => {
    acc[e.status] = (acc[e.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <main>
      <header className="toolbar">
        <div>
          <h1>Automatic Missing-Value Imputation</h1>
          <p className="muted">Predicting the best imputation algorithm from dataset characteristics with meta-learning</p>
        </div>
        <AdminLogin unlocked={unlocked} onChange={setUnlocked} />
      </header>
      {error && <p className="error">{error}</p>}

      <ProjectIntro />

      <h2 className="section-title"><span className="step-number">1</span> Benchmark</h2>
      {unlocked && (
        <div className="grid">
          <DatasetUpload onUploaded={() => refreshLists()} />
          <ExperimentLauncher
            datasets={datasets}
            onLaunched={(created) => {
              setSelectedId(created[created.length - 1].id);
              refreshLists();
            }}
          />
        </div>
      )}

      <section className="card">
        <h2>
          Experiments{' '}
          {Object.entries(statusCounts).map(([status, n]) => (
            <span key={status} className={`badge ${status}`}>
              {n} {status}
            </span>
          ))}
        </h2>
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

      <h2 className="section-title"><span className="step-number">2</span> Describe</h2>
      <MetaDatasetTable refreshKey={metaRefreshKey} />

      <h2 className="section-title"><span className="step-number">3</span> Learn</h2>
      <SelectorTrainer refreshKey={metaRefreshKey} report={report} onTrained={setReport} />

      <h2 className="section-title"><span className="step-number">4</span> Impute</h2>
      <ImputeDataset report={report} />
    </main>
  );
}
