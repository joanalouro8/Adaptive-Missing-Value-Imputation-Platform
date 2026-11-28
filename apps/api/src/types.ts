export interface DatasetRow {
  id: string;
  name: string;
  r2_key: string;
  num_rows: number | null;
  num_features: number | null;
  created_at: string;
}

export type ExperimentStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed';
export type RunStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface ExperimentRow {
  id: string;
  dataset_id: string;
  experiment_type: string;
  config_json: string;
  status: ExperimentStatus;
  idempotency_key: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExperimentRunRow {
  id: string;
  experiment_id: string;
  algorithm: string;
  params_json: string;
  status: RunStatus;
  execution_time_ms: number | null;
  error_message: string | null;
  scenario_json: string;          
  metafeatures_json: string;       
  selection_metric: string;        
  imputed_r2_key: string | null;
  created_at: string;
}

export interface ExperimentResultRow {
  id: string;
  run_id: string;
  algorithm: string | null;
  metric_name: string;
  metric_value: number;
  is_winner: number;
  created_at: string;
}

export interface JobQueueMessage {
  experimentId: string;
  datasetId: string;
  experimentType: string;
  enqueuedAt: string;
}