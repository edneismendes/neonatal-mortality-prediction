# Databricks notebook source
# MAGIC %md
# MAGIC # 01 · Lakeflow Declarative Pipeline (DLT): bronze → silver → gold
# MAGIC Medallion pipeline for the neonatal-mortality cohorts.
# MAGIC * **bronze**: raw SINASC (live births) and SIM (deaths) CSVs, read with Auto Loader.
# MAGIC * **silver**: SP-State births, neonatal deaths (age ≤ 28 days), the open deterministic linkage, expectations.
# MAGIC * **gold**: model-ready cohort with the paper's 8 predictors and cleaning rules.
# MAGIC
# MAGIC Pipeline configuration keys: `raw_path` (e.g. `/Volumes/saude/neonatal/raw/csv`).

# COMMAND ----------
import dlt
from pyspark.sql import functions as F, Window

RAW = spark.conf.get("raw_path", "/Volumes/saude/neonatal/raw/csv")


def autoload(folder):
    return (spark.readStream.format("cloudFiles")
            .option("cloudFiles.format", "csv").option("header", "true").option("sep", ";")
            .option("encoding", "ISO-8859-1").option("cloudFiles.inferColumnTypes", "false")
            .load(f"{RAW}/{folder}")
            .withColumn("_source_file", F.col("_metadata.file_path"))
            .withColumn("_ingested_at", F.current_timestamp()))

# COMMAND ----------
@dlt.table(comment="SINASC live-birth certificates, raw (all Brazil, all years in the volume).")
def bronze_sinasc():
    return autoload("sinasc")


@dlt.table(comment="SIM death certificates, raw (all Brazil).")
def bronze_sim():
    return autoload("sim")

# COMMAND ----------
@dlt.table(comment="Live births in Sao Paulo State (municipality of birth 35xxxx).")
@dlt.expect_or_drop("valid_birth_date", "DTNASC IS NOT NULL AND length(DTNASC) = 8")
@dlt.expect("weight_recorded", "PESO IS NOT NULL")
def silver_births_sp():
    b = dlt.read("bronze_sinasc").where(F.col("CODMUNNASC").startswith("35"))
    return (b.withColumn("ANONASC", F.substring("DTNASC", 5, 4).cast("int"))
             .withColumn("bid", F.xxhash64("_source_file", "contador")))


@dlt.table(comment="Neonatal deaths (SIM IDADE <= 228 means death within 28 days), non-fetal.")
def silver_neonatal_deaths():
    d = dlt.read("bronze_sim")
    return (d.withColumn("IDADE_N", F.col("IDADE").cast("int"))
             .where((F.col("IDADE_N") <= 228) & (F.coalesce(F.col("TIPOBITO"), F.lit("2")) == "2"))
             .withColumn("did", F.xxhash64("_source_file", "contador")))

# COMMAND ----------
# Open deterministic linkage: passes from strict to loose keys, 1:1 unique pairs only (see README, "Linkage").
PASSES = [["DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE", "SEMAGESTAC"],
          ["DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE"],
          ["DTNASC", "SEXO", "CODMUNRES", "PESO"],
          ["DTNASC", "SEXO", "CODMUNRES", "IDADEMAE", "SEMAGESTAC"],
          ["DTNASC", "CODMUNRES", "PESO", "IDADEMAE"]]


def norm(df):
    return (df.withColumn("DTNASC", F.lpad("DTNASC", 8, "0"))
              .withColumn("SEXO", F.when(F.col("SEXO").isin("1", "M"), "1").when(F.col("SEXO").isin("2", "F"), "2"))
              .withColumn("CODMUNRES", F.substring("CODMUNRES", 1, 6))
              .withColumn("PESO", F.when(F.col("PESO").cast("int").between(100, 7000), F.col("PESO").cast("int")))
              .withColumn("IDADEMAE", F.when(F.col("IDADEMAE").cast("int").between(10, 60), F.col("IDADEMAE").cast("int")))
              .withColumn("SEMAGESTAC", F.when(F.col("SEMAGESTAC").cast("int").between(15, 45), F.col("SEMAGESTAC").cast("int"))))


@dlt.table(comment="SINASC-SIM links (death id -> birth id) with the pass that made each link.")
def silver_linkage():
    B = norm(dlt.read("silver_births_sp")).select("bid", "DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE", "SEMAGESTAC")
    D = norm(dlt.read("silver_neonatal_deaths")).select("did", "DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE", "SEMAGESTAC")
    links = None
    for i, key in enumerate(PASSES, 1):
        b = B.dropna(subset=key); d = D.dropna(subset=key)
        if links is not None:
            b = b.join(links.select("bid"), "bid", "left_anti"); d = d.join(links.select("did"), "did", "left_anti")
        wk = Window.partitionBy(*key)
        b = b.withColumn("_n", F.count("*").over(wk)).where("_n = 1").drop("_n")
        d = d.withColumn("_n", F.count("*").over(wk)).where("_n = 1").drop("_n")
        m = d.join(b, key).select("did", "bid").withColumn("pass", F.lit(i))
        links = m if links is None else links.unionByName(m)
    return links

# COMMAND ----------
@dlt.table(comment="Gold: model-ready cohort (singletons, neonatal window, paper cleaning rules).")
@dlt.expect_or_drop("singleton", "GRAVIDEZ = 1")
def gold_cohort():
    b = dlt.read("silver_births_sp")
    l = dlt.read("silver_linkage")
    d = dlt.read("silver_neonatal_deaths").select("did", "IDADE_N", "CAUSABAS")
    x = (b.join(l, "bid", "left").join(d, "did", "left")
          .withColumn("OBITO", F.col("did").isNotNull().cast("int")))
    num = lambda c: F.col(c).cast("double")
    unknown = {"PARTO": [9], "IDANOMAL": [9], "APGAR5": [99], "APGAR1": [99], "LOCNASC": [9, 4],
               "IDADEMAE": [99], "ESCMAE2010": [9], "RACACORMAE": [9]}
    for c in ["IDADEMAE", "PESO", "SEMAGESTAC", "APGAR1", "APGAR5", "LOCNASC", "IDANOMAL", "PARTO",
              "GRAVIDEZ", "RACACORMAE", "ESCMAE2010"]:
        x = x.withColumn(c, num(c))
        if c in unknown:
            x = x.withColumn(c, F.when(F.col(c).isin(unknown[c]), None).otherwise(F.col(c)))
    x = (x.withColumn("PESO", F.when(F.col("PESO").between(250, 5500), F.col("PESO")))
          .withColumn("SEMAGESTAC", F.when(F.col("SEMAGESTAC").between(15, 45), F.col("SEMAGESTAC"))))
    return x.select("bid", "ANONASC", "CODMUNNASC", "CODMUNRES", "IDADEMAE", "PESO", "SEMAGESTAC", "APGAR1", "APGAR5",
                    "LOCNASC", "IDANOMAL", "PARTO", "GRAVIDEZ", "RACACORMAE", "ESCMAE2010", "OBITO", "IDADE_N", "CAUSABAS")
