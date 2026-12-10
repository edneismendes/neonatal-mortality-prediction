"""Step 1 - extract SINASC (live births) and SIM (deaths) for Sao Paulo State from the OpenDataSUS CSV zips.

Births: every live birth whose municipality of birth (CODMUNNASC) is in Sao Paulo State (IBGE code 35xxxx).
Deaths: every death certificate of an infant who died within 28 days of life (SIM IDADE <= 228),
from the national file, so SP-born babies who died in another state are kept for the linkage.
"""
import argparse, zipfile
from pathlib import Path
import pandas as pd

SINASC_COLS = ["CODMUNNASC", "CODMUNRES", "LOCNASC", "IDADEMAE", "GRAVIDEZ", "PARTO", "DTNASC", "SEXO",
               "APGAR1", "APGAR5", "PESO", "IDANOMAL", "SEMAGESTAC", "RACACORMAE", "ESCMAE2010", "CODESTAB"]
SIM_COLS = ["TIPOBITO", "DTOBITO", "DTNASC", "IDADE", "SEXO", "CODMUNRES", "CODMUNOCOR", "IDADEMAE",
            "GRAVIDEZ", "SEMAGESTAC", "PARTO", "PESO", "CAUSABAS"]


def read_zip(path, cols):
    with zipfile.ZipFile(path) as z:
        name = [n for n in z.namelist() if n.lower().endswith(".csv")][0]
        with z.open(name) as fh:
            head = fh.readline().decode("latin-1")
        sep = ";" if head.count(";") > head.count(",") else ","
        hdr = [c.strip().strip('"').upper() for c in head.strip().split(sep)]
        use = [c for c in cols if c in hdr]
        with z.open(name) as fh:
            df = pd.read_csv(fh, sep=sep, dtype=str, encoding="latin-1", low_memory=False,
                             usecols=lambda c: c.strip().strip('"').upper() in use)
    df.columns = [c.strip().strip('"').upper() for c in df.columns]
    for c in cols:
        if c not in df.columns:
            df[c] = pd.NA
    return df[cols]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="raw")
    ap.add_argument("--out", default="work")
    ap.add_argument("--birth-years", default="2022,2023,2024,2025")
    a = ap.parse_args()
    raw, out = Path(a.raw), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    years = [int(y) for y in a.birth_years.split(",")]

    for y in years:
        b = read_zip(raw / f"SINASC_{y}_csv.zip", SINASC_COLS)
        b = b[b["CODMUNNASC"].fillna("").str[:2] == "35"].copy()
        b["ANONASC"] = y
        b.to_parquet(out / f"sinasc_sp_{y}.parquet", index=False)
        print("SINASC", y, len(b))

    # deaths of the birth years and the following year (a baby born on 31 Dec dies up to 28 Jan)
    frames = []
    for y in sorted(set(years) | {max(years) + 1}):
        for fname in (f"DO{str(y)[2:]}OPEN_csv.zip", f"Mortalidade_Geral_{y}_csv.zip"):
            p = raw / fname
            if p.exists():
                d = read_zip(p, SIM_COLS)
                d["IDADE_N"] = pd.to_numeric(d["IDADE"], errors="coerce")
                d = d[(d["IDADE_N"] <= 228) & (d["TIPOBITO"].fillna("2") == "2")].copy()
                d["ANOOBITO"] = y
                frames.append(d)
                print("SIM", y, fname, len(d))
                break
    deaths = pd.concat(frames, ignore_index=True)
    deaths.to_parquet(out / "sim_neonatal_br.parquet", index=False)
    print("neonatal deaths (Brazil):", len(deaths))


if __name__ == "__main__":
    main()
