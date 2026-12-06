import io
import json
import os
import time
import urllib.error
import urllib.request
import numpy as np
import pandas as pd

from imputers import DISTANCE_METRICS, IMPUTER_REGISTRY
from features import extract_all
from missingness import MISSINGNESS_REGISTRY

API_BASE = os.getenv("ADAPTIVE_API_URL", "http://localhost:8787").rstrip("/")
RUNNER_SECRET = os.getenv("RUNNER_SECRET", "")
# Keep claiming jobs until the queue is empty, but stop starting new ones after this
# many seconds so we finish well inside the workflow's 60-minute timeout.
MAX_SECONDS = int(os.getenv("RUNNER_MAX_SECONDS", "2700"))


def api_request(
    path: str,
    method: str = "GET",
    payload: dict | None = None,
    raw_body: str | None = None,
    content_type: str = "application/json",
) -> str:
    url = f"{API_BASE}{path}"
    headers = {
        "Authorization": f"Bearer {RUNNER_SECRET}",
        "User-Agent": "adaptive-experiment-runner/1.0",
    }

    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, allow_nan=False).encode("utf-8")
    elif raw_body is not None:
        headers["Content-Type"] = content_type
        data = raw_body.encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read().decode("utf-8")


def check_registries(mechanism: str, candidates: list[str], metric: str) -> None:
    """Fail fast with a clear message if the config names something we don't have."""
    problems = []
    if mechanism not in MISSINGNESS_REGISTRY:
        problems.append(
            f"unknown mechanism '{mechanism}' (available: {sorted(MISSINGNESS_REGISTRY)})"
        )
    for name in candidates:
        if name not in IMPUTER_REGISTRY:
            problems.append(
                f"unknown imputer '{name}' (available: {sorted(IMPUTER_REGISTRY)})"
            )
    if metric not in DISTANCE_METRICS:
        problems.append(
            f"unknown metric '{metric}' (available: {sorted(DISTANCE_METRICS)})"
        )
    if problems:
        raise ValueError("; ".join(problems))


def run_scenario(
    exp_id: str, run: dict, df: pd.DataFrame, candidates: list[str]
) -> dict:
    """Execute one missingness scenario and return its report for /complete."""
    t0 = time.perf_counter()
    scenario = run["scenario"]
    metric_name = run["selection_metric"]

    numeric = df.select_dtypes(include="number")
    rng = np.random.default_rng(scenario["seed"])
    df_missing, mask = MISSINGNESS_REGISTRY[scenario["mechanism"]](
        numeric, scenario["rate"], rng
    )

    if not mask.any():
        raise ValueError(
            f"rate {scenario['rate']} hid no cells; the dataset is too small for this rate"
        )

    metafeatures = extract_all(df_missing)

    metric = DISTANCE_METRICS[metric_name]
    scored = []
    for name in candidates:
        imputed = IMPUTER_REGISTRY[name](df_missing)
        value = metric(numeric, imputed, mask)
        if not np.isfinite(value):
            raise ValueError(f"imputer '{name}' produced a non-finite {metric_name}")
        scored.append((value, candidates.index(name), name, imputed))

    # Lowest distance wins; ties go to the candidate listed first in the config.
    scored.sort(key=lambda s: (s[0], s[1]))
    winner_name, winner_imputed = scored[0][2], scored[0][3]

    output = df.copy()
    output[numeric.columns] = winner_imputed
    api_request(
        f"/jobs/{exp_id}/runs/{run['id']}/artifact",
        method="POST",
        raw_body=output.to_csv(index=False),
        content_type="text/csv",
    )

    return {
        "run_id": run["id"],
        "status": "completed",
        "execution_time_ms": max(1, int((time.perf_counter() - t0) * 1000)),
        "metafeatures": metafeatures,
        "scores": [
            {
                "algorithm": name,
                "metric_name": metric_name,
                "metric_value": value,
                "is_winner": name == winner_name,
            }
            for value, _, name, _ in scored
        ],
    }


def failed_report(run: dict, message: str) -> dict:
    return {
        "run_id": run["id"],
        "status": "failed",
        "execution_time_ms": 0,
        "error_message": message[:2000],
    }


def execute_job(job: dict) -> None:
    exp = job["experiment"]
    dataset = job["dataset"]
    runs = job["runs"]
    config = exp["config"]
    candidates = config["candidates"]

    try:
        check_registries(
            config["missingness"]["mechanism"], candidates, config["selection_metric"]
        )

        csv_text = api_request(f"/datasets/{dataset['id']}?download=true")
        df = pd.read_csv(io.StringIO(csv_text))
        if df.select_dtypes(include="number").shape[1] == 0:
            raise ValueError("dataset has no numeric columns to impute")
    except Exception as exc:
        print(f"[runner] experiment {exp['id']} failed before any scenario: {exc}")
        api_request(
            f"/jobs/{exp['id']}/complete",
            method="POST",
            payload={
                "status": "failed",
                "runs": [failed_report(r, str(exc)) for r in runs],
            },
        )
        raise

    reports = []
    for run in runs:
        try:
            reports.append(run_scenario(exp["id"], run, df, candidates))
            print(
                f"[runner] run {run['id']} (rate {run['scenario']['rate']}) completed"
            )
        except Exception as exc:
            print(
                f"[runner] run {run['id']} (rate {run['scenario']['rate']}) failed: {exc}"
            )
            reports.append(failed_report(run, str(exc)))

    any_completed = any(r["status"] == "completed" for r in reports)
    api_request(
        f"/jobs/{exp['id']}/complete",
        method="POST",
        payload={"status": "completed" if any_completed else "failed", "runs": reports},
    )


def main() -> None:
    if not RUNNER_SECRET:
        raise SystemExit("[runner] RUNNER_SECRET is not set")

    # Drain mode: one runner processes queued experiments until none are left. Every
    # dispatch starts a runner, but if one dispatch is lost (rate limit, outage), any
    # other runner picks that experiment up, so nothing stays "queued" forever.
    started = time.monotonic()
    processed, failed = 0, 0
    try:
        while time.monotonic() - started < MAX_SECONDS:
            data = json.loads(api_request("/jobs/claim", method="POST"))
            job = data.get("job")
            if not job:
                break
            print(f"[runner] claimed {job['experiment']['id']}")
            try:
                execute_job(job)
            except Exception as exc:
                # execute_job already reported the failure to the API; move on to the next job.
                print(f"[runner] experiment {job['experiment']['id']} failed: {exc}")
                failed += 1
            processed += 1
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        print(f"[runner] HTTP {err.code}: {body}")
        raise SystemExit(1)

    if processed == 0:
        print("[runner] no queued experiment, nothing to do")
    else:
        print(f"[runner] done: {processed} experiment(s) processed, {failed} failed")
    if failed:
        raise SystemExit(1)  # makes the GitHub Actions run red so failures are visible


if __name__ == "__main__":
    main()
