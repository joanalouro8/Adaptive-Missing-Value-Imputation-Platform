-- Migration number: 0002 	 2026-11-26T17:23:41.761Z
ALTER TABLE experiment_runs ADD COLUMN scenario_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE experiment_runs ADD COLUMN metafeatures_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE experiment_runs ADD COLUMN selection_metric TEXT NOT NULL DEFAULT 'RMSE';
ALTER TABLE experiment_runs ADD COLUMN imputed_r2_key TEXT;