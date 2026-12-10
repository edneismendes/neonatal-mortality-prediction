"""Step 2 - deterministic SINASC-SIM linkage for Sao Paulo State births.

The paper used linked files produced by CEInfo and the Ministry of Health with names and the birth-certificate
number; those are not public. The open files carry no identifier, so this step links on the fields both
certificates share, in passes from the strictest to the loosest key, accepting a pair only when it is unique on
both sides (1:1). Each pass works on what earlier passes left unmatched.
"""
import argparse
from pathlib import Path
import numpy as np
import pandas as pd

PASSES = [
    ("P1 date+sex+residence+weight+mother age+gest. weeks", ["DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE", "SEMAGESTAC"]),
    ("P2 date+sex+residence+weight+mother age", ["DTNASC", "SEXO", "CODMUNRES", "PESO", "IDADEMAE"]),
    ("P3 date+sex+residence+weight", ["DTNASC", "SEXO", "CODMUNRES", "PESO"]),
    ("P4 date+sex+residence+mother age+gest. weeks", ["DTNASC", "SEXO", "CODMUNRES", "IDADEMAE", "SEMAGESTAC"]),
    ("P5 date+residence+weight+mother age", ["DTNASC", "CODMUNRES", "PESO", "IDADEMAE"]),
]


def norm(df):
    out = pd.DataFrame(index=df.index)
    out["DTNASC"] = df["DTNASC"].astype("string").str.zfill(8)
    out["SEXO"] = df["SEXO"].astype("string").replace({"M": "1", "F": "2", "0": pd.NA, "9": pd.NA, "I": pd.NA})
    out["CODMUNRES"] = df["CODMUNRES"].astype("string").str[:6]
    for c in ["PESO", "IDADEMAE", "SEMAGESTAC"]:
        v = pd.to_numeric(df[c], errors="coerce")
        if c == "IDADEMAE":
            v = v.where(v.between(10, 60))
        if c == "PESO":
            v = v.where(v.between(100, 7000))
        if c == "SEMAGESTAC":
            v = v.where(v.between(15, 45))
        out[c] = v.astype("Int64").astype("string")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default="work")
    ap.add_argument("--birth-years", default="2022,2023,2024,2025")
    a = ap.parse_args()
    w = Path(a.work)
    births = pd.concat([pd.read_parquet(w / f"sinasc_sp_{y}.parquet") for y in a.birth_years.split(",")],
                       ignore_index=True)
    births["bid"] = np.arange(len(births))
    deaths = pd.read_parquet(w / "sim_neonatal_br.parquet").reset_index(drop=True)
    deaths["did"] = np.arange(len(deaths))
    # only deaths of babies born in the birth years
    yrs = set(a.birth_years.split(","))
    deaths = deaths[deaths["DTNASC"].astype("string").str.zfill(8).str[-4:].isin(yrs)]

    B = norm(births); B["bid"] = births["bid"].values
    D = norm(deaths); D["did"] = deaths["did"].values
    links, report = [], []
    free_b, free_d = B, D
    for label, key in PASSES:
        b = free_b.dropna(subset=key); d = free_d.dropna(subset=key)
        b = b[~b.duplicated(key, keep=False)]
        d = d[~d.duplicated(key, keep=False)]
        m = d.merge(b, on=key, how="inner")[["did", "bid"]]
        links.append(m.assign(pass_=label))
        free_b = free_b[~free_b["bid"].isin(m["bid"])]
        free_d = free_d[~free_d["did"].isin(m["did"])]
        report.append({"pass": label, "links": len(m)})
        print(label, len(m))
    L = pd.concat(links, ignore_index=True)
    dd = deaths.set_index("did")
    L["IDADE"] = dd.loc[L["did"], "IDADE_N"].values
    L["CAUSABAS"] = dd.loc[L["did"], "CAUSABAS"].values
    births = births.merge(L[["bid", "IDADE", "CAUSABAS", "pass_"]], on="bid", how="left")
    births["OBITO"] = births["IDADE"].notna().astype(int)
    # SP-born deaths in SIM (death certificates whose residence is in SP), to report the linkage rate
    sp_deaths = deaths[deaths["CODMUNRES"].astype("string").str[:2] == "35"]
    rate = L["did"].isin(sp_deaths["did"]).sum() / max(1, len(sp_deaths))
    print("linked deaths:", len(L), "| SP-resident neonatal deaths in SIM:", len(sp_deaths),
          "| share of them linked: %.3f" % rate)
    pd.DataFrame(report + [{"pass": "SP-resident neonatal deaths in SIM", "links": len(sp_deaths)},
                           {"pass": "linked SP-resident deaths", "links": int(L["did"].isin(sp_deaths["did"]).sum())}]).to_csv(
        w / "linkage_report.csv", index=False)
    births.drop(columns=["bid"]).to_parquet(w / "births_linked_sp.parquet", index=False)


if __name__ == "__main__":
    main()
