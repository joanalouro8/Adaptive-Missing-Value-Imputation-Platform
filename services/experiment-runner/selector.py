import io
import json

import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesRegressor
from sklearn.impute import SimpleImputer
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import make_pipeline

from features import extract_all
from imputers import IMPUTER_REGISTRY

SEED = 0
EPS = 1e-12
TEST_SIZE = 0.25 
N_REPEATS = 10  

_state: dict = {}


def _new_model():
    return make_pipeline(
        SimpleImputer(strategy="median", keep_empty_features=True),
        ExtraTreesRegressor(n_estimators=300, min_samples_leaf=3, random_state=SEED),
    )


def _training_table(meta: dict, algorithms: list[str], metric: str):
    rows = pd.DataFrame(meta["rows"])
    if metric and "selection_metric" in rows:
        rows = rows[rows["selection_metric"] == metric]
    if rows.empty:
        raise ValueError(f"no completed runs scored with {metric}")
    feature_cols = list(meta["groups"]["features"])
    score_cols = [f"score_{a}" for a in algorithms]

    missing = [c for c in score_cols if c not in rows.columns]
    if missing:
        raise ValueError(f"no scores yet for: {', '.join(c[6:] for c in missing)}")
    unknown = [a for a in algorithms if a not in IMPUTER_REGISTRY]
    if unknown:
        raise ValueError(f"imputer(s) not available in the browser: {', '.join(unknown)}")

    usable = rows.dropna(subset=score_cols).reset_index(drop=True)
    scores = usable[score_cols].astype(float).to_numpy()
    X = usable[feature_cols].apply(pd.to_numeric, errors="coerce").astype(float)
    return usable, X, scores, feature_cols


def _relative(scores: np.ndarray) -> np.ndarray:
    return (scores + EPS) / (scores.min(axis=1, keepdims=True) + EPS)


def _evaluate(X, scores, groups, algorithms):
    if len(set(groups)) < 2:
        return None

    relative = _relative(scores)
    target = np.log(relative)
    labels = scores.argmin(axis=1)
    splitter = GroupShuffleSplit(n_splits=N_REPEATS, test_size=TEST_SIZE, random_state=SEED)

    per_split = []
    for train_idx, test_idx in splitter.split(X, labels, groups):
        model = _new_model().fit(X.iloc[train_idx], target[train_idx])
        chosen = np.asarray(model.predict(X.iloc[test_idx])).argmin(axis=1)
        rel_test, y_test = relative[test_idx], labels[test_idx]
        values, counts = np.unique(labels[train_idx], return_counts=True)
        majority = values[counts.argmax()] 

        split = {
            "accuracy": float((chosen == y_test).mean()),
            "baseline_accuracy": float((y_test == majority).mean()),
            "selector": float(rel_test[np.arange(len(test_idx)), chosen].mean()),
            "n_train_datasets": len(set(groups[train_idx])),
            "n_test_datasets": len(set(groups[test_idx])),
        }
        for i, a in enumerate(algorithms):
            split[f"fixed:{a}"] = float(rel_test[:, i].mean())
            split[f"fixed_best:{a}"] = float((y_test == i).mean())
        per_split.append(split)

    def stat(key):
        values = np.array([s[key] for s in per_split])
        return float(values.mean()), float(values.std())

    def row(name, kind, key, best_key):
        mean, std = stat(key)
        return {
            "name": name,
            "kind": kind,
            "mean_relative_error": mean,
            "std_relative_error": std,
            "best_rate": stat(best_key)[0],
        }

    strategies = [row("Meta-learning selector", "selector", "selector", "accuracy")]
    strategies += [row(f"Always {a}", "fixed", f"fixed:{a}", f"fixed_best:{a}") for a in algorithms]
    strategies.sort(key=lambda s: s["mean_relative_error"])

    best_fixed = min(
        (a for a in algorithms), key=lambda a: stat(f"fixed:{a}")[0]
    )
    wins = sum(s["selector"] < s[f"fixed:{best_fixed}"] for s in per_split)
    accuracy, accuracy_std = stat("accuracy")
    baseline, baseline_std = stat("baseline_accuracy")
    return {
        "method": f"{N_REPEATS} random splits by dataset: {100 - int(TEST_SIZE * 100)}% train, {int(TEST_SIZE * 100)}% test",
        "n_repeats": N_REPEATS,
        "n_train_datasets": per_split[0]["n_train_datasets"],
        "n_test_datasets": per_split[0]["n_test_datasets"],
        "accuracy": accuracy,
        "accuracy_std": accuracy_std,
        "baseline_accuracy": baseline,
        "baseline_accuracy_std": baseline_std,
        "best_fixed": best_fixed,
        "splits_selector_beats_best_fixed": int(wins),
        "strategies": strategies,
    }


def train(meta_json: str, algorithms_json: str, metric: str = "") -> str:
    meta = json.loads(meta_json)
    algorithms = json.loads(algorithms_json)
    if len(algorithms) < 2:
        raise ValueError("choose at least two imputers")

    usable, X, scores, feature_cols = _training_table(meta, algorithms, metric)
    if len(usable) < 4:
        raise ValueError(
            f"only {len(usable)} run(s) compared all of {', '.join(algorithms)}; "
            "run more tournaments with these candidates (at least 4 runs)"
        )

    groups = usable["dataset_id"].astype(str).to_numpy()
    evaluation = _evaluate(X, scores, groups, algorithms)

    model = _new_model().fit(X, np.log(_relative(scores)))
    _state.update(model=model, feature_cols=feature_cols, algorithms=algorithms)

    labels = np.array(algorithms)[scores.argmin(axis=1)]
    values, counts = np.unique(labels, return_counts=True)
    importances = model[-1].feature_importances_
    return json.dumps(
        {
            "algorithms": algorithms,
            "metric": metric or "any",
            "n_rows": int(len(usable)),
            "n_rows_skipped": int(len(meta["rows"]) - len(usable)), 
            "n_datasets": int(len(set(groups))),
            "winner_counts": {str(v): int(c) for v, c in zip(values, counts)},
            "feature_importance": sorted(
                (
                    {"feature": f.removeprefix("mf_"), "importance": float(i)}
                    for f, i in zip(feature_cols, importances)
                ),
                key=lambda d: -d["importance"],
            ),
            "evaluation": evaluation,
        }
    )


def predict_and_impute(csv_text: str) -> str:
    if "model" not in _state:
        raise ValueError("train the selector first")

    df = pd.read_csv(io.StringIO(csv_text))
    numeric = df.select_dtypes(include="number")
    if numeric.shape[1] == 0:
        raise ValueError("the file has no numeric columns")
    n_missing = int(numeric.isna().sum().sum())
    if n_missing == 0:
        raise ValueError("the numeric columns have no missing values: nothing to impute")

    metafeatures = extract_all(numeric)
    X = pd.DataFrame([{f"mf_{k}": v for k, v in metafeatures.items()}])
    X = X.reindex(columns=_state["feature_cols"]).astype(float)

    algorithms = _state["algorithms"]
    predicted = np.exp(np.asarray(_state["model"].predict(X))[0]) 
    chosen = algorithms[int(predicted.argmin())]

    imputed = IMPUTER_REGISTRY[chosen](numeric)
    output = df.copy()
    output[numeric.columns] = imputed

    return json.dumps(
        {
            "algorithm": chosen,
            "predicted_relative_error": dict(
                sorted(zip(algorithms, map(float, predicted)), key=lambda kv: kv[1])
            ),
            "metafeatures": metafeatures,
            "n_rows": int(len(df)),
            "numeric_columns": [str(c) for c in numeric.columns],
            "skipped_columns": [str(c) for c in df.columns if c not in numeric.columns],
            "n_missing": n_missing,
            "n_still_missing": int(output[numeric.columns].isna().sum().sum()),
            "csv": output.to_csv(index=False),
        }
    )
