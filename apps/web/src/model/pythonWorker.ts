import featuresPy from '../../../../services/experiment-runner/features.py?raw';
import imputersPy from '../../../../services/experiment-runner/imputers.py?raw';
import selectorPy from '../../../../services/experiment-runner/selector.py?raw';

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';

interface Pyodide {
    loadPackagesFromImports(code: string): Promise<void>;
    runPython(code: string): unknown;
    pyimport(name: string): Record<string, (...args: string[]) => string>;
    FS: { writeFile(path: string, data: string): void };
}

export type WorkerTask =
    | { type: 'train'; meta: string; algorithms: string; metric: string }
    | { type: 'predict'; csv: string };
export type WorkerRequest = WorkerTask & { id: number };

export type WorkerResponse =
    | { id: number; ok: true; result: string }
    | { id: number; ok: false; error: string }
    | { status: string };

const scope = self as unknown as {
    postMessage(message: WorkerResponse): void;
    onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};
let pyodidePromise: Promise<Pyodide> | null = null;

function status(text: string) {
    scope.postMessage({ status: text });
}

async function boot(): Promise<Pyodide> {
    status('Downloading the Python runtime (first time only, then cached)…');
    const { loadPyodide } = (await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`)) as {
        loadPyodide: (opts: { indexURL: string }) => Promise<Pyodide>;
    };
    const pyodide = await loadPyodide({ indexURL: PYODIDE_URL });

    // Reads the import lines of the Python files and downloads those packages
    // (numpy, pandas, scikit-learn… or e.g. lightgbm if a new imputer imports it).
    status('Loading Python packages (numpy, pandas, scikit-learn…)');
    for (const code of [featuresPy, imputersPy, selectorPy]) {
        await pyodide.loadPackagesFromImports(code);
    }

    const dir = '/home/pyodide';
    pyodide.FS.writeFile(`${dir}/features.py`, featuresPy);
    pyodide.FS.writeFile(`${dir}/imputers.py`, imputersPy);
    pyodide.FS.writeFile(`${dir}/selector.py`, selectorPy);
    pyodide.runPython(`import sys\nif "${dir}" not in sys.path: sys.path.insert(0, "${dir}")\nimport selector`);
    status('Python ready');
    return pyodide;
}

function pythonMessage(err: unknown): string {
    const text = err instanceof Error ? err.message : String(err);
    const lines = text.trim().split('\n');
    return lines[lines.length - 1].replace(/^\w*Error: /, '');
}

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
    const req = event.data;

    let pyodide: Pyodide;
    try {
        pyodidePromise ??= boot();
        pyodide = await pyodidePromise;
    } catch (err) {
        pyodidePromise = null; 
        scope.postMessage({ id: req.id, ok: false, error: `Could not load Python: ${String(err)}` });
        return;
    }

    try {
        const selector = pyodide.pyimport('selector');
        if (req.type === 'train') {
            status('Training the selector…');
            const result = selector.train(req.meta, req.algorithms, req.metric);
            scope.postMessage({ id: req.id, ok: true, result: String(result) });
        } else {
            status('Computing meta-features, choosing and running the imputer…');
            const result = selector.predict_and_impute(req.csv);
            scope.postMessage({ id: req.id, ok: true, result: String(result) });
        }
    } catch (err) {
        scope.postMessage({ id: req.id, ok: false, error: pythonMessage(err) });
    }
};
