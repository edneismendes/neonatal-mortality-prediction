# Databricks notebook source
# MAGIC %md
# MAGIC # 02 · Train the paper's four models with MLflow + Unity Catalog
# MAGIC Same recipe as Furtado et al. (2027): 8 predictors, median imputation + standardisation, one-hot categoricals,
# MAGIC CatBoost / XGBoost / LightGBM tuned with Hyperopt TPE (100 evaluations, 10-fold stratified CV, F1, seed 42)
# MAGIC and an unpenalised logistic regression. Thresholds (0.5, max sens+spec, sens ≥ 0.80) and a sigmoid
# MAGIC calibrator are fixed on the validation year. Every model is registered in Unity Catalog with the alias `champion`.
# MAGIC
# MAGIC Cluster: Databricks Runtime ML (CPU). `%pip install` adds catboost/hyperopt if the runtime lacks them.

# COMMAND ----------
# MAGIC %pip install catboost==1.2.* hyperopt==0.2.7 lightgbm xgboost --quiet

# COMMAND ----------
dbutils.widgets.text("catalog", "saude")
dbutils.widgets.text("schema", "neonatal")
dbutils.widgets.text("train_years", "2022,2023")
dbutils.widgets.text("val_year", "2024")
dbutils.widgets.text("evals", "100")
dbutils.widgets.text("folds", "10")
catalog, schema = dbutils.widgets.get("catalog"), dbutils.widgets.get("schema")
train_years = [int(y) for y in dbutils.widgets.get("train_years").split(",")]
val_year = int(dbutils.widgets.get("val_year"))
EVALS, FOLDS = int(dbutils.widgets.get("evals")), int(dbutils.widgets.get("folds"))

# COMMAND ----------
import sys, os
sys.path.append(os.path.abspath("."))          # neonatal_core.py lives next to this notebook
import mlflow, numpy as np
from mlflow.models import infer_signature
import neonatal_core as nc

mlflow.set_registry_uri("databricks-uc")
user = spark.sql("select current_user()").first()[0]
mlflow.set_experiment(f"/Users/{user}/neonatal_mortality_prediction")

cohort = spark.table(f"{catalog}.{schema}.gold_cohort").where(f"CODMUNNASC = '{nc.SP_CODE}'").toPandas()
cohort = nc.clean(cohort.rename(columns={"IDADE_N": "IDADE"}))
train = cohort[cohort.ANONASC.isin(train_years)]
val = cohort[cohort.ANONASC == val_year]
Xtr, ytr = train[nc.FEATURES], train.OBITO.values
Xva, yva = val[nc.FEATURES], val.OBITO.values
print(len(train), ytr.sum(), len(val), yva.sum())

# COMMAND ----------
import joblib, json, tempfile

for name, label in nc.MODELS_ORDER:
    with mlflow.start_run(run_name=label) as run:
        mlflow.log_params({"model": name, "train_years": train_years, "val_year": val_year, "evals": EVALS, "folds": FOLDS})
        params, cv_f1 = ({}, None) if name == "logistic_regression" else nc.tune(name, Xtr, ytr, EVALS, FOLDS)
        pipe = nc.make_pipeline(name, params).fit(Xtr, ytr)
        p_val = pipe.predict_proba(Xva)[:, 1]
        thresholds = nc.operating_points(yva, p_val)
        sigmoid = nc.fit_sigmoid(p_val, yva)
        mlflow.log_params({f"hp_{k}": v for k, v in params.items()})
        if cv_f1 is not None:
            mlflow.log_metric("cv_f1", cv_f1)
        from sklearn.metrics import roc_auc_score, average_precision_score
        mlflow.log_metrics({"val_auroc": roc_auc_score(yva, p_val), "val_auprc": average_precision_score(yva, p_val)})
        mlflow.log_dict(thresholds, "thresholds.json")
        with tempfile.TemporaryDirectory() as d:
            joblib.dump(sigmoid, f"{d}/sigmoid.joblib"); mlflow.log_artifact(f"{d}/sigmoid.joblib")
        info = mlflow.sklearn.log_model(pipe, name="model", signature=infer_signature(Xtr.head(100), p_val[:100]),
                                        input_example=Xtr.head(5),
                                        registered_model_name=f"{catalog}.{schema}.neonatal_{name}")
        client = mlflow.MlflowClient()
        client.set_registered_model_alias(f"{catalog}.{schema}.neonatal_{name}", "champion", info.registered_model_version)
        client.set_model_version_tag(f"{catalog}.{schema}.neonatal_{name}", info.registered_model_version,
                                     "thresholds", json.dumps(thresholds))
        print(label, params, thresholds)
