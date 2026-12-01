import csv
import io
import json
import os
import statistics
import time
import urllib.error
import urllib.request

API_BASE = os.getenv("ADAPTIVE_API_URL", "http://localhost:8787").rstrip("/")
RUNNER_SECRET = os.getenv("RUNNER_SECRET", "adaptive-dev-secret-123")


def api_request(path: str, method: str = "GET", payload: dict | None = None) -> str:
    url = f"{API_BASE}{path}"
    headers = {
        "Authorization": f"Bearer {RUNNER_SECRET}",
        "User-Agent": "adaptive-experiment-runner/1.0",
    }

    data = None

    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8")


def analyze_csv(csv_text: str) -> dict[str, float]:
    reader = csv.DictReader(io.StringIO(csv_text))
    rows = list(reader)
    columns = reader.fieldnames or []

    total_cells = len(rows) * len(columns)
    missing_cells = 0
    numeric_values: list[float] = []

    for row in rows:
        for col in columns:
            val = (row.get(col) or "").strip()
            if val == "" or val.lower() in {"na", "nan", "null", "none"}:
                missing_cells += 1
            else:
                try:
                    numeric_values.append(float(val))
                except ValueError:
                    pass

    missing_ratio = 0
    if total_cells > 0:
        missing_ratio = (missing_cells / total_cells)

    mean_val = 0
    if numeric_values:
        mean_val = statistics.fmean(numeric_values)

    std_val = 0
    if len(numeric_values) > 1:
        std_val = statistics.stdev(numeric_values)


    return {
        "row_count": float(len(rows)),
        "column_count": float(len(columns)),
        "missing_cells": float(missing_cells),
        "missing_ratio": round(missing_ratio, 4),
        "global_numeric_mean": round(mean_val, 4),
        "global_numeric_std": round(std_val, 4),
    }


def execute_job(job: dict) -> None:
    exp = job["experiment"]
    dataset = job["dataset"]
    runs = job["runs"]

    try:
        csv_text = api_request(f"/datasets/{dataset['id']}?download=true")
        stats = analyze_csv(csv_text)

        candidates = exp["config"]["candidates"]
        run_reports = []
        for run in runs:
            t0 = time.perf_counter()

            # Dummy scores for now
            scores = []
            for i, algorithm in enumerate(candidates):
                scores.append({
                    "algorithm": algorithm,
                    "metric_name": run["selection_metric"],
                    "metric_value": float(i + 1),
                    "is_winner": i == 0,
                })

            elapsed_ms = max(1, int((time.perf_counter() - t0) * 1000))

            run_reports.append(
                {
                    "run_id": run["id"],
                    "status": "completed",
                    "execution_time_ms": elapsed_ms,
                    "metafeatures": {"missing_ratio": stats["missing_ratio"]},
                    "scores": scores,
                }
            )

        api_request(
            f"/jobs/{exp['id']}/complete",
            method="POST",
            payload={"status": "completed", "runs": run_reports},
        )

    except Exception as exc:
        failed_runs = []

        for run in runs:
            failed_runs.append({
                            "run_id": run["id"],
                            "status": "failed",
                            "execution_time_ms": 0,
                            "error_message": str(exc),
                        })

        api_request(
            f"/jobs/{exp['id']}/complete",
            method="POST",
            payload={"status": "failed", "runs": failed_runs},
        )
        raise


def main() -> None:
    try:
        raw = api_request("/jobs/claim", method="POST")
        data = json.loads(raw)
        if data.get("job"):
            execute_job(data["job"])

    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        print(f"[runner] HTTP {err.code}: {body}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
