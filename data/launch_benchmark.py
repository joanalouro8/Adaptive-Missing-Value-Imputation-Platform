import argparse
import getpass
import json
import os
import urllib.error
import urllib.request
import uuid
from pathlib import Path

DEFAULT_API = "https://adaptive-api.joana-dev.workers.dev"
DATA_DIR = Path(__file__).parent / "benchmark"


def request(api: str, path: str, token: str, method: str = "GET", body: bytes | None = None,
            headers: dict | None = None) -> dict:
    req = urllib.request.Request(f"{api}{path}", data=body, method=method, headers={
        "Authorization": f"Bearer {token}",
        "User-Agent": "imputation-benchmark-launcher",
        **(headers or {}),
    })
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raise SystemExit(f"{method} {path} -> HTTP {err.code}: {err.read().decode('utf-8', 'replace')}")


def upload(api: str, token: str, file: Path) -> dict:
    boundary = uuid.uuid4().hex
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{file.name}"\r\n'
        "Content-Type: text/csv\r\n\r\n"
    ).encode() + file.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    return request(api, "/datasets", token, "POST", body,
                   {"Content-Type": f"multipart/form-data; boundary={boundary}"})["dataset"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=os.getenv("ADAPTIVE_API_URL", DEFAULT_API))
    parser.add_argument("--seeds", default="1,2,3")
    parser.add_argument("--rates", default="0.1,0.2,0.3,0.4,0.5")
    parser.add_argument("--candidates", default="mean,median,knn,iterative,missforest")
    parser.add_argument("--metric", default="NRMSE")
    parser.add_argument("--data-dir", default=str(DATA_DIR), help="folder with the CSV files")
    args = parser.parse_args()

    api = args.api.rstrip("/")
    token = os.getenv("ADMIN_TOKEN") or getpass.getpass("Admin token (input hidden): ")
    seeds = [int(s) for s in args.seeds.split(",")]
    rates = [float(r) for r in args.rates.split(",")]
    candidates = [c.strip() for c in args.candidates.split(",")]

    request(api, "/auth/check", token)

    files = sorted(Path(args.data_dir).glob("*.csv"))
    existing = {d["name"]: d for d in request(api, "/datasets", token)["datasets"]}
    datasets = []
    for file in files:
        if file.name in existing:
            datasets.append(existing[file.name])
        else:
            datasets.append(upload(api, token, file))
            print(f"uploaded {file.name}")
    print(f"{len(datasets)} datasets ready ({len(datasets) - sum(f.name in existing for f in files)} new)")

    created = reused = 0
    for seed in seeds:
        for ds in datasets:
            key = f"benchmark:{args.metric}:{args.rates}:{ds['name']}:{seed}"
            body = {
                "dataset_id": ds["id"],
                "experiment_type": "imputation_benchmark",
                "config": {
                    "missingness": {"mechanism": "MCAR", "rates": rates},
                    "candidates": candidates,
                    "selection_metric": args.metric,
                    "seed": seed,
                },
            }
            result = request(api, "/experiments", token, "POST", json.dumps(body).encode(),
                             {"Content-Type": "application/json", "Idempotency-Key": key})
            if result.get("deduplicated"):
                reused += 1
            else:
                created += 1
        print(f"seed {seed}: {len(datasets)} experiments submitted")
    print(f"done: {created} created, {reused} already existed. Watch progress on the website or in GitHub Actions.")


if __name__ == "__main__":
    main()
