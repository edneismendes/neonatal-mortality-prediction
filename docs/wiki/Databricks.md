# Databricks

`databricks/databricks.yml` deploys one pipeline and one job.

1. `00_ingest_opendatasus.py`: downloads the zips to `/Volumes/<catalog>/<schema>/raw`, unzips them and writes `ref_divisoes_sp`.
2. `01_pipeline_dlt.py`: Auto Loader bronze tables, silver births/deaths/linkage with expectations, gold cohort.
3. `02_train_models.py`: tuning, MLflow runs, Unity Catalog models `neonatal_<model>` with alias `champion` and thresholds as a version tag.
4. `03_score_batch.py`: `gold_predictions`, `gold_predictions_municipio`, `gold_model_metrics` and the view `vw_predicoes_territorio`.

`job.json` and `pipeline.json` are the same definitions for the REST APIs (replace the `<you>` workspace path).
