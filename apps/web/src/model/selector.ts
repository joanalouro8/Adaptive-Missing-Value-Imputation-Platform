import type { MetaDataset } from '../api/client';
import type { WorkerRequest, WorkerResponse, WorkerTask } from './pythonWorker';

export interface Strategy {
    name: string;
    kind: 'selector' | 'fixed';
    mean_relative_error: number; // chosen error / best error, averaged; 1.0 = always the best
    std_relative_error: number; // spread over the repeated splits
    best_rate: number; // share of runs where this strategy picked the actual winner
}

export interface TrainReport {
    algorithms: string[];
    metric: string;
    n_rows: number;
    n_rows_skipped: number;
    n_datasets: number;
    winner_counts: Record<string, number>;
    feature_importance: { feature: string; importance: number }[];
    evaluation: {
        method: string;
        n_repeats: number;
        n_train_datasets: number;
        n_test_datasets: number;
        accuracy: number;
        accuracy_std: number;
        baseline_accuracy: number;
        baseline_accuracy_std: number;
        best_fixed: string;
        splits_selector_beats_best_fixed: number;
        strategies: Strategy[];
    } | null;
}

export interface ImputeResult {
    algorithm: string;
    predicted_relative_error: Record<string, number>; // expected error / best error, lowest first
    metafeatures: Record<string, number>;
    n_rows: number;
    numeric_columns: string[];
    skipped_columns: string[];
    n_missing: number;
    n_still_missing: number;
    csv: string;
}

type Pending = { resolve: (value: string) => void; reject: (reason: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const statusListeners = new Set<(status: string) => void>();

function getWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('./pythonWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if ('status' in msg) {
            statusListeners.forEach((listener) => listener(msg.status));
            return;
        }
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error));
    };
    return worker;
}

function call(task: WorkerTask): Promise<string> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const request: WorkerRequest = { ...task, id };
        getWorker().postMessage(request);
    });
}

export function onStatus(listener: (status: string) => void): () => void {
    statusListeners.add(listener);
    return () => statusListeners.delete(listener);
}

export async function trainSelector(meta: MetaDataset, algorithms: string[], metric: string): Promise<TrainReport> {
    const result = await call({
        type: 'train',
        meta: JSON.stringify(meta),
        algorithms: JSON.stringify(algorithms),
        metric,
    });
    return JSON.parse(result) as TrainReport;
}

export async function imputeWithSelector(csv: string): Promise<ImputeResult> {
    return JSON.parse(await call({ type: 'predict', csv })) as ImputeResult;
}
