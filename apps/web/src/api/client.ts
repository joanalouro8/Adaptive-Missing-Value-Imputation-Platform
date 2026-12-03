const API_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:8787').replace(/\/$/, '');


export type ExperimentStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed';
export type RunStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface Dataset {
    id: string;
    name: string;
    r2_key: string;
    num_rows: number | null;
    num_features: number | null;
    created_at: string;
}

export interface TournamentConfig {
    missingness: { mechanism: string; rates: number[] };
    candidates: string[];
    selection_metric: string;
    seed: number;
}

export interface Experiment {
    id: string;
    dataset_id: string;
    experiment_type: string;
    status: ExperimentStatus;
    idempotency_key: string | null;
    created_at: string;
    updated_at: string;
}

export interface ExperimentListItem extends Experiment {
    dataset_name: string;
}

export interface Scenario {
    mechanism: string;
    rate: number;
    seed: number;
}

export interface RunResult {
    id: string;
    run_id: string;
    algorithm: string | null;
    metric_name: string;
    metric_value: number;
    is_winner: boolean;
    created_at: string;
}

export interface Run {
    id: string;
    experiment_id: string;
    status: RunStatus;
    execution_time_ms: number | null;
    error_message: string | null;
    selection_metric: string;
    imputed_r2_key: string | null;
    scenario: Scenario;
    metafeatures: Record<string, number>;
    winner: string | null;
    results: RunResult[];
}

export interface ExperimentDetail {
    experiment: Experiment & { config: TournamentConfig };
    runs: Run[];
}

export interface CreateExperimentInput {
    dataset_id: string;
    config: {
        missingness: { mechanism: string; rates: number[] };
        candidates: string[];
        selection_metric?: string;
        seed?: number;
    };
}

export type MetaCell = string | number | null;

export interface MetaDataset {
    columns: string[];
    groups: { identity: string[]; features: string[]; targets: string[] };
    rows: Record<string, MetaCell>[];
    count: number;
}


export interface FieldError {
    path: string;
    message: string;
}

export class ApiError extends Error {
    status: number;
    details: FieldError[];

    constructor(status: number, message: string, details: FieldError[] = []) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.details = details;
    }
}


async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${API_BASE}${path}`, init);
    } catch {
        throw new ApiError(0, `Cannot reach the API at ${API_BASE}`);
    }

    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
        const err = (body ?? {}) as { error?: string; details?: FieldError[] };
        throw new ApiError(
            response.status,
            err.error ?? `Request failed with status ${response.status}`,
            Array.isArray(err.details) ? err.details : []
        );
    }

    return body as T;
}


export async function listDatasets(): Promise<Dataset[]> {
    const data = await request<{ datasets: Dataset[] }>('/datasets');
    return data.datasets;
}

export async function uploadDataset(file: File, name?: string): Promise<Dataset> {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);

    const data = await request<{ dataset: Dataset }>('/datasets', { method: 'POST', body: form });
    return data.dataset;
}

export async function listExperiments(): Promise<ExperimentListItem[]> {
    const data = await request<{ experiments: ExperimentListItem[] }>('/experiments');
    return data.experiments;
}

export function getExperiment(id: string): Promise<ExperimentDetail> {
    return request<ExperimentDetail>(`/experiments/${encodeURIComponent(id)}`);
}

export async function createExperiment(
    input: CreateExperimentInput,
    idempotencyKey: string
): Promise<{ experiment: Experiment; deduplicated: boolean }> {
    const data = await request<{ experiment: Experiment; deduplicated?: boolean }>('/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
    return { experiment: data.experiment, deduplicated: data.deduplicated === true };
}

export function getMetaDataset(): Promise<MetaDataset> {
    return request<MetaDataset>('/meta-dataset');
}

export function metaDatasetCsvUrl(): string {
    return `${API_BASE}/meta-dataset?format=csv`;
}