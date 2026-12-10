# Neonatal mortality prediction · São Paulo State

A dashboard and a Databricks pipeline that reproduce the four machine-learning models of

> Furtado M, Soares MQ, Schuch HS, dos Santos HG, Batista AFM, Diniz CSG, Chiavegatto Filho ADP.
> **Geographic transportability of machine learning models for neonatal mortality prediction across Brazilian municipalities.**
> *Annals of Epidemiology* 125 (2027) 110322. [doi:10.1016/j.annepidem.2026.110322](https://doi.org/10.1016/j.annepidem.2026.110322) (CC BY 4.0).
> Authors' code: [labdaps/neonatal_mortality_transportability](https://github.com/labdaps/neonatal_mortality_transportability)

with the newest open SINASC (live births) and SIM (deaths) data from the Brazilian Ministry of Health.

**Live demo:** [https://edneimendes.com.br/neonatal/](https://edneimendes.com.br/neonatal/)

## What it shows

- **Choropleth map** of São Paulo State by Municipality, Health Region, DRS and RRAS: predicted neonatal deaths, predicted rate per 1,000 live births, observed (linked) deaths, observed/predicted ratio and share of newborns flagged. Choose model, birth year, mother's residence or place of birth, and native or sigmoid-recalibrated probabilities.
- **Side panel**: AUROC/AUPRC/sensitivity gauges, a radar comparing the four models, a 1,000-newborn waffle per operating point, ROC and precision–recall curves, SHAP importance, calibration and decision curves, per-municipality AUROC beeswarm, fairness by maternal race, education and age, and detection by day of death.
- **Risk calculator** running the fitted logistic-regression weights in the browser (educational only).
- **Databricks tab** with the Job, the Lakeflow Declarative Pipeline (DLT), the Asset Bundle and the notebooks, all downloadable.
- Texts in Portuguese, English and Spanish.

## Quick start

It is a static page with no keys and no backend:

```bash
npx serve .          # or: python -m http.server 8000
```

Open `http://localhost:3000/` (or `:8000`).

## Rebuild the data

```bash
pip install -r pipeline/requirements.txt
mkdir -p pipeline/raw && cd pipeline/raw
curl -O https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINASC/csv/SINASC_2025_csv.zip   # repeat for 2022-2024
curl -O https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SIM/csv/DO25OPEN_csv.zip         # DO24OPEN, Mortalidade_Geral_2022/2023
cd ..
python 01_extract.py --raw raw --out work
python 02_link.py --work work
python 03_train.py --work work --models models --evals 100 --folds 10
python 04_score.py --work work --models models --out ../data --names work/mun_names.json
```

`work/mun_names.json` maps each 6-digit IBGE code to `[name, population]`.

## Databricks

`databricks/` holds a ready Asset Bundle:

```bash
cd databricks
databricks bundle validate && databricks bundle deploy -t dev
databricks bundle run neonatal_mortality_prediction -t dev
```

Job tasks: `ingest_opendatasus` → `pipeline_bronze_silver_gold` (DLT) → `train_models` (Hyperopt + MLflow, models registered in Unity Catalog with alias `champion`) → `score_and_publish` (gold tables and a territory view for AI/BI dashboards). `databricks/models/` has the fitted models used by the demo (see `VERSIONS.txt`).

## Method and differences from the paper

Same: the eight predictors, cleaning rules, singleton births, preprocessing, the four models, the Hyperopt search space, seed 42, three operating points and the sigmoid calibrator fixed on the validation year, training in São Paulo city and testing transportability elsewhere.

Different:
- Data: SINASC and SIM 2022–2025 (2025 preliminary). Training São Paulo city 2022–2023, validation 2024, test 2025; the external test is the rest of São Paulo State.
- Linkage: open files carry no names or birth-certificate number, so births and deaths are linked deterministically on birth date, sex, municipality of residence, birth weight, mother's age and gestational weeks, 1:1 only (86.4% of SP-resident neonatal deaths matched; the Ministry's linkage in the paper matched 93%).
- The authors' fitted models were not published, so the models were retrained with their recipe. The demo used 30 Hyperopt evaluations × 5 folds; the Databricks job uses the paper's 100 × 10.

Result: CatBoost local AUROC 0.966 (paper 0.966), AUPRC 0.494 (paper 0.596).

The models support risk stratification; they are not ready screening tools. Any use needs an explicit operating point, local recalibration and subgroup monitoring.

## Data and credits

Brazilian Ministry of Health (SINASC, SIM via OpenDataSUS), IBGE municipal mesh, SES-SP health divisions. Aggregated data only: no personal identification is published.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; every change reaches `master` through a pull request reviewed by the maintainer. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report vulnerabilities as described in [SECURITY.md](SECURITY.md). More detail lives in the [wiki](https://github.com/edneismendes/neonatal-mortality-prediction/wiki).

## License

Code: MIT (see [LICENSE](LICENSE)). The paper is © its authors under CC BY 4.0.
