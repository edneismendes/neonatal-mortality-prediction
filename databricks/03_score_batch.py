# Databricks notebook source
# MAGIC %md
# MAGIC # 03 · Batch scoring and evaluation → gold tables for the dashboard
# MAGIC Loads the `champion` version of each model from Unity Catalog, scores every SP-State birth of the
# MAGIC scoring years and writes:
# MAGIC * `gold_predictions` (one row per birth and model: probability, flags at the three operating points)
# MAGIC * `gold_predictions_municipio` (expected deaths = Σ probabilities, observed deaths, flagged newborns)
# MAGIC * `gold_model_metrics` (AUROC, AUPRC, calibration, operating points; local = SP city, external = rest of the state)

# COMMAND ----------
dbutils.widgets.text("catalog", "saude")
dbutils.widgets.text("schema", "neonatal")
dbutils.widgets.text("score_years", "2024,2025")
dbutils.widgets.text("test_year", "2025")
catalog, schema = dbutils.widgets.get("catalog"), dbutils.widgets.get("schema")
years = [int(y) for y in dbutils.widgets.get("score_years").split(",")]
test_year = int(dbutils.widgets.get("test_year"))

# COMMAND ----------
import sys, os, json
sys.path.append(os.path.abspath("."))
import mlflow, numpy as np, pandas as pd
from sklearn.metrics import roc_auc_score, average_precision_score
import neonatal_core as nc
mlflow.set_registry_uri("databricks-uc")
client = mlflow.MlflowClient()

births = spark.table(f"{catalog}.{schema}.gold_cohort").where(f"ANONASC in ({','.join(map(str, years))})").toPandas()
births = nc.clean(births.rename(columns={"IDADE_N": "IDADE"}))

preds, agg, metrics = [], [], []
for name, label in nc.MODELS_ORDER:
    uri = f"models:/{catalog}.{schema}.neonatal_{name}@champion"
    mv = client.get_model_version_by_alias(f"{catalog}.{schema}.neonatal_{name}", "champion")
    thr = json.loads(mv.tags["thresholds"])
    model = mlflow.sklearn.load_model(uri)
    p = model.predict_proba(births[nc.FEATURES])[:, 1]
    df = births[["bid", "ANONASC", "CODMUNNASC", "OBITO"]].assign(model=name, probability=p)
    for k, t in thr.items():
        df[f"flag_{k.replace('.', '')}"] = (p >= t).astype(int)
    preds.append(df)
    g = df.groupby(["ANONASC", "CODMUNNASC"]).agg(births=("OBITO", "size"), observed=("OBITO", "sum"),
                                                  expected=("probability", "sum"),
                                                  flagged_max_sens_spec=("flag_max_sens_spec", "sum")).reset_index()
    agg.append(g.assign(model=name))
    test = df[df.ANONASC == test_year]
    for scope, part in [("local", test[test.CODMUNNASC == nc.SP_CODE]), ("external", test[test.CODMUNNASC != nc.SP_CODE])]:
        y, q = part.OBITO.values, part.probability.values
        a, b = nc.cal_int_slope(y, q)
        row = {"model": name, "scope": scope, "n": len(y), "deaths": int(y.sum()), "auroc": roc_auc_score(y, q),
               "auprc": average_precision_score(y, q), "cal_intercept": a, "cal_slope": b,
               "scaled_brier": nc.scaled_brier(y, q)}
        for k, t in thr.items():
            row |= {f"{k}_{m}": v for m, v in nc.counts_metrics(y, q, t).items() if m in ("sensitivity", "specificity", "ppv", "flagged")}
        metrics.append(row)

spark.createDataFrame(pd.concat(preds)).write.mode("overwrite").saveAsTable(f"{catalog}.{schema}.gold_predictions")
spark.createDataFrame(pd.concat(agg)).write.mode("overwrite").saveAsTable(f"{catalog}.{schema}.gold_predictions_municipio")
spark.createDataFrame(pd.DataFrame(metrics)).write.mode("overwrite").saveAsTable(f"{catalog}.{schema}.gold_model_metrics")
display(spark.table(f"{catalog}.{schema}.gold_model_metrics"))

# COMMAND ----------
# MAGIC %md
# MAGIC ### Territory roll-up (DRS / RRAS / Health Region) for an AI/BI dashboard
# MAGIC `ref_divisoes_sp` maps each IBGE municipality code to DRS, RRAS and Health Region (file `divisoes_sp.csv`).

# COMMAND ----------
# MAGIC %sql
# MAGIC CREATE OR REPLACE VIEW IDENTIFIER(:catalog || '.' || :schema || '.vw_predicoes_territorio') AS
# MAGIC SELECT p.ANONASC AS ano, p.model, d.drs, d.rras, d.regiao_saude, p.CODMUNNASC AS municipio,
# MAGIC        SUM(p.births) AS nascidos_vivos, SUM(p.observed) AS obitos_observados,
# MAGIC        ROUND(SUM(p.expected), 1) AS obitos_preditos,
# MAGIC        ROUND(1000 * SUM(p.expected) / SUM(p.births), 2) AS taxa_predita_mil,
# MAGIC        SUM(p.flagged_max_sens_spec) AS recem_nascidos_sinalizados
# MAGIC FROM IDENTIFIER(:catalog || '.' || :schema || '.gold_predictions_municipio') p
# MAGIC LEFT JOIN IDENTIFIER(:catalog || '.' || :schema || '.ref_divisoes_sp') d ON d.cod_ibge6 = p.CODMUNNASC
# MAGIC GROUP BY ALL
