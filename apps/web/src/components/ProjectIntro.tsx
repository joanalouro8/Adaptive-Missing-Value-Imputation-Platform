const STEPS = [
    {
        title: 'Benchmark',
        text: 'Hide values at several missing rates in datasets with known answers, run every candidate imputer, and score each one on the hidden cells only.',
    },
    {
        title: 'Describe',
        text: 'For every run, measure the incomplete dataset meta-features and complexity.',
    },
    {
        title: 'Learn',
        text: 'Train a classifier on a meta-dataset using dataset characteristics as inputs and the best-performing imputer as the target output.',
    },
    {
        title: 'Impute',
        text: 'Given a new incomplete dataset, the system extracts its characteristics, predicts the most suitable imputer, and automatically applies it to fill the missing values.',
    },
];

export function ProjectIntro() {
    return (
        <section className="card intro">
            <p className="intro-question">
                Can the characteristics of a dataset tell us which missing-value imputation algorithm will work best on
                it?
            </p>
            <p>
                This project compares imputation techniques (mean, median, KNN, Iterative Imputation and MissForest)
                across datasets with different structural properties and missingness patterns, then uses meta-learning
                to learn the relationship between data characteristics and imputation performance. The result is an
                adaptive algorithm for previously unseen datasets.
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
