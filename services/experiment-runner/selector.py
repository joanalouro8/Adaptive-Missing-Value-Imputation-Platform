import io
import json

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import make_pipeline

from features import extract_all
from imputers import IMPUTER_REGISTRY

SEED = 0
EPS = 1e-12
TEST_SIZE = 0.25  

_state: dict = {}


def _new_model():
    return make_pipeline(
        SimpleImputer(strategy="median", keep_empty_features=True),
        RandomForestClassifier(
            n_estimators=300,
            min_samples_leaf=2,
            class_weight="balanced", 
            random_state=SEED,
        ),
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
    labels = np.array(algorithms)[scores.argmin(axis=1)] 
    X = usable[feature_cols].apply(pd.to_numeric, errors="coerce").astype(float)
    return usable, X, labels, scores, feature_cols


def _relative(scores: np.ndarray, chosen: np.ndarray) -> np.ndarray:
    best = scores.min(axis=1)
    picked = scores[np.arange(len(scores)), chosen]
    return (picked + EPS) / (best + EPS)


def _evaluate(X, labels, scores, groups, names, algorithms):
    n_groups = len(set(groups))
    if n_groups < 2:
        return None
    splitter = GroupShuffleSplit(n_splits=1, test_size=TEST_SIZE, random_state=SEED)
    train_idx, test_idx = next(splitter.split(X, labels, groups))

    model = _new_model().fit(X.iloc[train_idx], labels[train_idx])
    predicted = model.predict(X.iloc[test_idx])
    y_test, s_test = labels[test_idx], scores[test_idx]

    values, counts = np.unique(labels[train_idx], return_counts=True)
    majority = values[counts.argmax()] 

    index = {a: i for i, a in enumerate(algorithms)}
    pred_idx = np.array([index[p] for p in predicted])
    strategies = [
        {
            "name": "Meta-learning selector",
            "kind": "selector",
            "mean_relative_rmse": float(_relative(s_test, pred_idx).mean()),
            "best_rate": float((predicted == y_test).mean()),
        }
    ]
    for a in algorithms:
        fixed = np.full(len(y_test), index[a])
        strategies.append(
            {
                "name": f"Always {a}",
                "kind": "fixed",
                "mean_relative_rmse": float(_relative(s_test, fixed).mean()),
                "best_rate": float((y_test == a).mean()),
            }
        )
    strategies.sort(key=lambda s: s["mean_relative_rmse"])

    return {
        "method": f"hold-out: {100 - int(TEST_SIZE * 100)}% of datasets for training, {int(TEST_SIZE * 100)}% for testing",
        "n_train_rows": int(len(train_idx)),
        "n_train_datasets": int(len(set(groups[train_idx]))),
        "n_test_rows": int(len(test_idx)),
        "n_test_datasets": int(len(set(groups[test_idx]))),
        "test_datasets": sorted(set(names[test_idx])),
        "accuracy": float((predicted == y_test).mean()),
        "baseline_accuracy": float((y_test == majority).mean()),
        "strategies": strategies,
    }


def train(meta_json: str, algorithms_json: str, metric: str = "") -> str:
    meta = json.loads(meta_json)
    algorithms = json.loads(algorithms_json)
    if len(algorithms) < 2:
        raise ValueError("choose at least two imputers")

    usable, X, labels, scores, feature_cols = _training_table(meta, algorithms, metric)
    if len(usable) < 4:
        raise ValueError(
            f"only {len(usable)} run(s) compared all of {', '.join(algorithms)}; "
            "run more tournaments with these candidates (at least 4 runs)"
        )

    groups = usable["dataset_id"].astype(str).to_numpy()
    names = (usable["dataset_name"] if "dataset_name" in usable else usable["dataset_id"]).astype(str).to_numpy()
    evaluation = _evaluate(X, labels, scores, groups, names, algorithms)

    model = _new_model().fit(X, labels)
    _state.update(model=model, feature_cols=feature_cols, algorithms=algorithms)

    importances = model[-1].feature_importances_
    values, counts = np.unique(labels, return_counts=True)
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

    model = _state["model"]
    probabilities = model.predict_proba(X)[0]
    classes = [str(c) for c in model.classes_]
    chosen = classes[int(probabilities.argmax())]

    imputed = IMPUTER_REGISTRY[chosen](numeric)
    output = df.copy()
    output[numeric.columns] = imputed

    return json.dumps(
        {
            "algorithm": chosen,
            "probabilities": dict(
                sorted(zip(classes, map(float, probabilities)), key=lambda kv: -kv[1])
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
