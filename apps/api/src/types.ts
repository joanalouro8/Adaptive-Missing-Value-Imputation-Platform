export interface DatasetRow {
  id: string;
  name: string;
  r2_key: string;
  num_rows: number | null;
  num_features: number | null;
  created_at: string;
}