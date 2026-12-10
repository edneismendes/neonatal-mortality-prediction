"""Step 3 - tune and fit the four models on Sao Paulo city births, fix operating points and calibrators.

Cohorts mirror the paper with the newest open data:
  training   = Sao Paulo city births of --train-years (paper: 2012-2014)
  validation = Sao Paulo city births of --val-year (paper: 2015) -> thresholds and calibrators only
Paper settings: Hyperopt TPE, 100 evaluations, 10-fold stratified CV, F1. Use --evals/--folds to trade time.
"""
import argparse, json, time
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
import neonatal_core as nc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default="work")
    ap.add_argument("--models", default="models")
    ap.add_argument("--train-years", default="2022,2023")
    ap.add_argument("--val-year", type=int, default=2024)
    ap.add_argument("--evals", type=int, default=100)
    ap.add_argument("--folds", type=int, default=10)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    md = Path(a.models); md.mkdir(parents=True, exist_ok=True)
    logf = open(md / "train_log.txt", "a")
    def log(s):
        print(s, flush=True); logf.write(s + "\n"); logf.flush()

    births = nc.clean(pd.read_parquet(Path(a.work) / "births_linked_sp.parquet"))
    city = births[births["CODMUNNASC"] == nc.SP_CODE]
    ty = [int(y) for y in a.train_years.split(",")]
    train = city[city["ANONASC"].isin(ty)]; val = city[city["ANONASC"] == a.val_year]
    Xtr, ytr = train[nc.FEATURES], train["OBITO"].values
    Xva, yva = val[nc.FEATURES], val["OBITO"].values
    log(f"train {len(train)} births / {ytr.sum()} deaths; validation {len(val)} / {yva.sum()}")
    meta_p = md / "meta.json"
    meta = json.loads(meta_p.read_text()) if meta_p.exists() else {}
    meta.update({"train_years": ty, "val_year": a.val_year, "evals": a.evals, "folds": a.folds,
                 "n_train": int(len(train)), "deaths_train": int(ytr.sum()),
                 "n_val": int(len(val)), "deaths_val": int(yva.sum())})
    meta.setdefault("models", {})
    names = [n for n, _ in nc.MODELS_ORDER if not a.only or n in a.only.split(",")]
    for name in names:
        t0 = time.time()
        if name == "logistic_regression":
            params, cvf1 = {}, None
        else:
            params, cvf1 = nc.tune(name, Xtr, ytr, a.evals, a.folds, log=log)
        model = nc.make_pipeline(name, params).fit(Xtr, ytr)
        pv = model.predict_proba(Xva)[:, 1]
        thr = nc.operating_points(yva, pv)
        cal = nc.fit_sigmoid(pv, yva)
        joblib.dump({"pipeline": model, "thresholds": thr, "sigmoid": cal, "params": params},
                    md / f"model_{name}.joblib", compress=3)
        meta["models"][name] = {"params": {k: (float(v) if isinstance(v, (np.floating, float)) else v) for k, v in params.items()},
                                "cv_f1": cvf1, "thresholds": thr, "seconds": round(time.time() - t0)}
        meta_p.write_text(json.dumps(meta, indent=1, default=str))
        log(f"{name}: params={params} cvF1={cvf1} thresholds={thr} ({time.time()-t0:.0f}s)")


if __name__ == "__main__":
    main()
