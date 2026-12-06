const STEPS = [
    {
        title: 'Benchmark',
        text: 'Hide values at several missing rates in datasets with known answers, run every candidate imputer, and score each one on the hidden cells only.',
    },
    {
        title: 'Describe',
        text: 'For every run, measure the incomplete dataset: size, missingness, skewness, outliers, correlation and intrinsic dimensionality.',
    },
    {
        title: 'Learn',
        text: 'Train a classifier on the meta-dataset: dataset characteristics in, best imputer out. Evaluate it on datasets it has never seen.',
    },
    {
        title: 'Impute',
        text: 'Give it a new incomplete dataset: it measures it, predicts the most suitable imputer and applies it.',
    },
];

export function ProjectIntro() {
    return (
        <section className="card intro">
            <p>
                Can the characteristics of a dataset tell us which missing-value imputation algorithm will work best
                on it? This project compares imputation techniques (mean, median, KNN, Iterative Imputation and
                MissForest) across datasets with different structural properties and missingness patterns, then
                uses <strong>meta-learning</strong> to learn the relationship between data characteristics and
                imputation performance. The result is an adaptive algorithm for previously unseen datasets, compared
                against fixed imputation strategies to test whether data-aware selection leads to better imputation.
            </p>
            <ol className="steps">
                {STEPS.map((step, i) => (
                    <li key={step.title}>
                        <span className="step-number">{i + 1}</span>
                        <div>
                            <strong>{step.title}</strong>
                            <p className="muted">{step.text}</p>
                        </div>
                    </li>
                ))}
            </ol>
        </section>
    );
}
