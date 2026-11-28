-- Migration number: 0003 	 2026-11-28T12:50:53.344Z
ALTER TABLE experiment_results ADD COLUMN algorithm TEXT;
ALTER TABLE experiment_results ADD COLUMN is_winner INTEGER NOT NULL DEFAULT 0 CHECK (is_winner IN (0, 1));
CREATE UNIQUE INDEX idx_results_run_algo_metric ON experiment_results (run_id, algorithm, metric_name);
CREATE UNIQUE INDEX idx_results_one_winner_per_run ON experiment_results (run_id, metric_name) WHERE is_winner = 1;
CREATE INDEX idx_experiments_status_created ON experiments (status, created_at);