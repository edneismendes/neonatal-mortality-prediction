# Databricks notebook source
# MAGIC %md
# MAGIC # 00 · Ingest SINASC and SIM from OpenDataSUS into a Unity Catalog volume
# MAGIC Downloads the yearly CSV zips (the same Ministry of Health registries used by Furtado et al., 2027)
# MAGIC into `/Volumes/<catalog>/<schema>/raw/`. Re-running only fetches files whose size changed.
# MAGIC
# MAGIC Task 1 of the job `neonatal_mortality_prediction` (see `job.json` / `databricks.yml`).

# COMMAND ----------
dbutils.widgets.text("catalog", "saude")
dbutils.widgets.text("schema", "neonatal")
dbutils.widgets.text("birth_years", "2022,2023,2024,2025")
catalog = dbutils.widgets.get("catalog")
schema = dbutils.widgets.get("schema")
years = [int(y) for y in dbutils.widgets.get("birth_years").split(",")]

spark.sql(f"CREATE SCHEMA IF NOT EXISTS {catalog}.{schema}")
spark.sql(f"CREATE VOLUME IF NOT EXISTS {catalog}.{schema}.raw")
RAW = f"/Volumes/{catalog}/{schema}/raw"

# COMMAND ----------
import os, requests

BASE = "https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br"
files = [f"SINASC/csv/SINASC_{y}_csv.zip" for y in years]
# SIM: the "DOyyOPEN" file is the newest release of a year; older years only have "Mortalidade_Geral"
for y in sorted(set(years) | {max(years) + 1}):
    files += [f"SIM/csv/DO{str(y)[2:]}OPEN_csv.zip", f"SIM/csv/Mortalidade_Geral_{y}_csv.zip"]

for key in files:
    url, dest = f"{BASE}/{key}", f"{RAW}/{key.split('/')[-1]}"
    head = requests.head(url, timeout=60)
    if head.status_code != 200:
        print("not published:", key); continue
    size = int(head.headers.get("Content-Length", 0))
    if os.path.exists(dest) and os.path.getsize(dest) == size:
        print("up to date:", key); continue
    with requests.get(url, stream=True, timeout=600) as r, open(dest, "wb") as fh:
        for chunk in r.iter_content(1 << 20):
            fh.write(chunk)
    print("downloaded:", key, size)

# COMMAND ----------
# Unzip next to the zips so Auto Loader / the pipeline can read plain CSV
import zipfile
for z in [f for f in os.listdir(RAW) if f.endswith("_csv.zip")]:
    with zipfile.ZipFile(f"{RAW}/{z}") as zf:
        for n in zf.namelist():
            target = f"{RAW}/csv/{'sinasc' if z.startswith('SINASC') else 'sim'}/{n}"
            if not os.path.exists(target):
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with zf.open(n) as src, open(target, "wb") as dst:
                    dst.write(src.read())
print(dbutils.fs.ls(f"{RAW}/csv/sinasc"), dbutils.fs.ls(f"{RAW}/csv/sim"))

# COMMAND ----------
# Reference table: municipality -> DRS / RRAS / Health Region (SES-SP divisions, shipped as divisoes_sp.csv)
import pandas as pd
ref = pd.read_csv(os.path.abspath("divisoes_sp.csv"), dtype=str)
spark.createDataFrame(ref).write.mode("overwrite").saveAsTable(f"{catalog}.{schema}.ref_divisoes_sp")
