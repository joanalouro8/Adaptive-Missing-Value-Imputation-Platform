# Automatic Missing-Value Imputation

**A meta-learning platform that benchmarks imputation algorithms and predicts the best strategy for unseen datasets using an edge control plane, isolated batch runners, and client-side WebAssembly inference.**

**[Live Demo](https://auto-imputation.joana-dev.workers.dev)** 

![Benchmark view: 114 tournaments on 38 OpenML datasets, with per-rate scores and meta-features](docs/images/benchmark.jpg)

---

## The Problem and the Approach

Real-world tabular datasets frequently contain missing values, yet no single imputation algorithm (Mean, Median, KNN, MICE, MissForest) performs best across all datasets. Selecting the wrong one degrades the model accuracy, while running a full grid search on every new dataset is slow and expensive.

This system automates algorithm selection through a four-stage meta-learning pipeline:

1. **Benchmark:** Artificially mask values in complete reference datasets, run candidate imputers, and score each.
2. **Describe:** Each run is described by meta-features and complexity of the *incomplete* data.
3. **Learn:** Train a meta-classifier to map dataset meta-features to the winning imputer.
4. **Impute:** Drop a new CSV into the browser.A local Python runtime describes the data, predicts the optimal imputer, and returns the cleaned dataset without the file ever leaving the client.

---

## Example of results

The benchmark covers **38 numeric-only OpenML datasets × 3 seeds × 5 missing rates = 570 runs**, with 5 candidates: mean, median, KNN, iterative (MICE-style) and MissForest. The selector is evaluated on **10 random 75/25 splits by dataset**: each time it is tested on ~10 datasets it never saw during training.

The selector beats the best fixed strategy in 6 of 10 splits, and the landmarking features are its most important inputs. MissForest is a strong default.

![Selector report and automatic imputation of a new dataset, running in the browser](docs/images/selector.jpg)



---

## Key Engineering Decisions

### Designing Around Real-World Constraints

Rather than forcing heavy machine learning workloads onto a single backend, the architecture splits responsibilities based on runtime constraints:

* **Thin Edge Control Plane (Workers, D1, R2, Queues):** On the Workers runtime, CPU time per request is tightly bounded. So the Worker acts as a fast, zero-cold-start orchestration layer using **Hono** and **TypeScript**, managing state in **D1**, storing dataset artifacts in **R2** and decoupling experiment creation from execution via **Queues** with a dead-letter queue for failed dispatches.
* **Burst Compute on Ephemeral Runners (GitHub Actions):** Heavy benchmark tournaments are offloaded to isolated CI runners triggered asynchronously via `repository_dispatch`. Each runner authenticates with its own bearer token and drains the queue, claiming experiments until none remain, so a lost or rate-limited dispatch never strands a job. It executes the Python benchmark suite and reports each experiment's results back in a single transaction.
* **Privacy-Preserving Edge Inference (Pyodide / WebAssembly):** Users shouldn't have to upload sensitive CSVs just to clean them. By compiling the exact same Python feature extraction and imputation modules into **WebAssembly** inside a Web Worker, inference runs entirely on the user's machine, eliminating server compute costs and ensuring zero data retention.

### Distributed Reliability and Concurrency

* **Idempotent Experiment Creation:** `POST /experiments` requires an `Idempotency-Key`. Replaying a request returns the original experiment. Reusing a key with a mismatched payload fails fast. Race conditions are resolved deterministically at the storage layer via D1 `UNIQUE` constraints.
* **Atomic Job Claiming:** Queued consumers check current state before dispatching to safely handle at-least-once delivery. Runners claim work using a single query in D1, guaranteeing two runners never execute the same job.
* **Database-Enforced Invariants:** Rather than relying solely on application-level checks, schema migrations enforce correctness through `CHECK` constraints, partial unique indexes (one winning run per experiment), and `ON CONFLICT DO NOTHING` clauses for replay-safe result ingestion.
* **Resilient Batch Launches:** Launching $N \times M$ (datasets × seeds) tournaments derives deterministic idempotency keys per item, allowing interrupted batch submissions to resume cleanly without duplicates.

### Security and Access Control

* **Scoped Authentication and Fail-Closed Defaults:** Administrative mutations and runner callbacks (`/jobs/*`) are separated into distinct bearer tokens validated via timing-safe comparison. If environment secrets are absent, protected routes fail closed rather than exposing endpoints.
---

## API Overview

| Method and Endpoint | Auth | Description |
| --- | --- | --- |
| `GET /health` | Public | Liveness and D1 connectivity check |
| `GET /datasets` · `GET /datasets/:id` | Public | List datasets or stream raw CSV (`?download=true`) from R2 |
| `POST /datasets` | Admin | Upload multipart CSV (≤ 50 MiB) to R2 and register metadata |
| `GET /experiments` · `GET /experiments/:id` | Public | Query experiment status, run metrics, and winning imputer |
| `POST /experiments` | Admin | Enqueue a benchmark tournament (supports `Idempotency-Key`) |
| `GET /meta-dataset` | Public | Export the compiled meta-learning dataset (`json` or `?format=csv`) |
| `POST /jobs/claim` | Runner | Atomically claim the next queued experiment |
| `POST /jobs/:exp/runs/:run/artifact` | Runner | Upload winning imputed CSV artifact to R2 |
| `POST /jobs/:exp/complete` | Runner | Commit run scores and meta-features in a single transaction |

---

## Repository Structure

```text
├── apps/
│   ├── api/                 # Cloudflare Worker (Hono, Zod), D1 migrations, Queue consumer
│   └── web/                 # React 19 + Vite SPA (served via Workers Static Assets)
│       └── src/model/       # Web Worker executing Pyodide (Python in WebAssembly)
├── services/
│   └── experiment-runner/   # Core Python ML engine (missingness, imputers, meta-features)
├── data/                    # 38 numeric-only OpenML datasets
├── .github/workflows/       # Ephemeral runner workflow triggered via repository_dispatch
└── docs/                    # Evaluation methodology, benchmarks, and results

```
---

## Tech Stack

**Edge & Infrastructure:** Cloudflare Workers · D1 · R2 · Queues · Wrangler · GitHub Actions

**Backend & Frontend:** TypeScript · Hono · Zod · React 19 · Vite

**Machine Learning & Runtime:** Python · Pyodide (WebAssembly) · scikit-learn · pandas · NumPy


## Research
To know more about the results of this algorithm see here: [the scientific side of this project](docs/RESEARCH.md)

