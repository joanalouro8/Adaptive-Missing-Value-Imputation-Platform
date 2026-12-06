"""Download the benchmark datasets from OpenML as numeric-only CSV files.

Usage (from the repository root, with the runner's virtualenv):
    services/experiment-runner/.venv/bin/python data/fetch_openml.py

What it does, for every dataset id below:
  - downloads the data and its attribute list from the public OpenML API
  - keeps ONLY numeric attributes: nominal ones (usually the class label),
    row identifiers and attributes OpenML marks as "ignore" are dropped
  - keeps only complete rows (the benchmark hides values itself, so it needs ground truth)
  - caps very large datasets at MAX_ROWS with a fixed random sample, so one
    tournament (5 rates x 5 imputers, incl. MissForest) stays a few minutes
  - writes data/benchmark/<name>.csv and a manifest with source and licence
"""

import io
import json
import time
import urllib.request
from pathlib import Path

import pandas as pd

MAX_ROWS = 2000
SEED = 0
OUT = Path(__file__).parent / "benchmark"

# OpenML dataset ids: varied size, dimensionality, correlation, skewness and domain.
DATASET_IDS = [
    61,     # iris
    187,    # wine
    37,     # diabetes (Pima)
    1510,   # wdbc (breast cancer, 30 features)
    1462,   # banknote-authentication
    1464,   # blood-transfusion-service-center
    41,     # glass
    54,     # vehicle
    36,     # segment
    59,     # ionosphere
    40,     # sonar (60 features, 208 rows)
    1499,   # seeds
    39,     # ecoli
    181,    # yeast
    1489,   # phoneme
    1067,   # kc1 (software metrics)
    40983,  # wilt (remote sensing)
    1467,   # climate-model-simulation-crashes
    1494,   # qsar-biodeg (41 features)
    1504,   # steel-plates-fault
    53,     # heart-statlog
    1523,   # vertebra-column
    1465,   # breast-tissue
    40691,  # wine-quality-red
    230,    # machine_cpu
    560,    # bodyfat
    223,    # stock
    209,    # quake
    8,      # liver-disorders
    11,     # balance-scale (integer grid)
    195,    # auto_price
    507,    # space_ga
    189,    # kin8nm (robot arm simulation)
    44959,  # concrete_compressive_strength
    43919,  # airfoil_self_noise
    43918,  # energy_efficiency
    42370,  # yacht_hydrodynamics
    227,    # cpu_small
]

API = "https://www.openml.org/api/v1/json"


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "imputation-benchmark-fetcher"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.load(resp)


def get_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "imputation-benchmark-fetcher"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read().decode("utf-8")


def fetch(did: int) -> dict:
    info = get_json(f"{API}/data/{did}")["data_set_description"]
    features = get_json(f"{API}/data/features/{did}")["data_features"]["feature"]

    numeric = [
        f["name"]
        for f in features
        if f["data_type"] == "numeric"
        and f.get("is_ignore") != "true"
        and f.get("is_row_identifier") != "true"
    ]

    # OpenML serves the data as ARFF: a header of "@attribute" lines, then CSV rows after "@data".
    arff = get_text(info["url"])
    body = arff[arff.lower().index("@data") + len("@data"):]
    if body.lstrip().startswith("{"):
        raise ValueError("sparse ARFF format is not supported")
    columns = [f["name"] for f in sorted(features, key=lambda f: int(f["index"]))]
    df = pd.read_csv(
        io.StringIO(body), header=None, names=columns, na_values=["?"],
        quotechar="'", skipinitialspace=True, comment="%",
    )
    df = df[numeric].apply(pd.to_numeric, errors="coerce").dropna()
    df = df.loc[:, df.std() > 0]  # a constant column carries no information to impute from

    original_rows = len(df)
    if len(df) > MAX_ROWS:
        df = df.sample(n=MAX_ROWS, random_state=SEED).sort_index()

    name = info["name"].lower().replace(" ", "_")
    df.to_csv(OUT / f"{name}.csv", index=False)
    return {
        "file": f"{name}.csv",
        "openml_id": did,
        "openml_name": info["name"],
        "version": info.get("version"),
        "rows": len(df),
        "rows_original": original_rows,
        "columns": df.shape[1],
        "licence": info.get("licence", ""),
        "url": f"https://www.openml.org/d/{did}",
    }


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for did in DATASET_IDS:
        try:
            entry = fetch(did)
            manifest.append(entry)
            print(f"ok  {entry['file']:40s} {entry['rows']:>5} rows x {entry['columns']:>3} numeric cols")
        except Exception as exc:  # keep going: one broken dataset should not stop the rest
            print(f"ERR {did}: {exc}")
        time.sleep(0.5)  # be polite to the public API
    pd.DataFrame(manifest).to_csv(OUT / "manifest.csv", index=False)
    print(f"\n{len(manifest)} datasets written to {OUT}")


if __name__ == "__main__":
    main()
