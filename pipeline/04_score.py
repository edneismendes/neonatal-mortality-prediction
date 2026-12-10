"""Step 4 - evaluate on the newest year and score every Sao Paulo State birth; write the dashboard JSON.

local test    = Sao Paulo city births of --test-year (paper: 2016, MoH linkage)
external test = all other SP State municipalities of --test-year (paper: other Brazilian municipalities 2016)
Expected (predicted) neonatal deaths of a territory = sum of the model's probabilities over its births.
"""
import argparse, json
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score, average_precision_score, roc_curve, precision_recall_curve
import neonatal_core as nc

LABELS = dict(nc.MODELS_ORDER)
RNG = np.random.default_rng(nc.SEED)


def r(x, n=4):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)


def boot_ci(y, p, fn, B=200):
    y = np.asarray(y); p = np.asarray(p); pos = np.where(y == 1)[0]; neg = np.where(y == 0)[0]; vals = []
    for _ in range(B):
        i = np.concatenate([RNG.choice(pos, len(pos)), RNG.choice(neg, len(neg))])
        vals.append(fn(y[i], p[i]))
    return [r(np.percentile(vals, 2.5)), r(np.percentile(vals, 97.5))]


def curve_points(x, y, n=80):
    idx = np.unique(np.linspace(0, len(x) - 1, n).astype(int))
    return [[r(x[i], 4), r(y[i], 4)] for i in idx]


def evaluate(y, p, thr, ci=True):
    out = {"n": int(len(y)), "deaths": int(y.sum()), "prevalence": r(y.mean(), 5),
           "auroc": r(roc_auc_score(y, p)), "auprc": r(average_precision_score(y, p))}
    if ci:
        out["auroc_ci"] = boot_ci(y, p, roc_auc_score); out["auprc_ci"] = boot_ci(y, p, average_precision_score)
    a, b = nc.cal_int_slope(y, p)
    out.update({"cal_intercept": r(a), "cal_slope": r(b), "scaled_brier": r(nc.scaled_brier(y, p)),
                "observed": int(y.sum()), "expected": r(p.sum(), 1)})
    out["points"] = {k: {m: (r(v) if isinstance(v, float) else v) for m, v in nc.counts_metrics(y, p, t).items()} | {"threshold": r(t, 5)}
                     for k, t in thr.items()}
    fpr, tpr, _ = roc_curve(y, p); out["roc"] = curve_points(fpr, tpr)
    pr, rc, _ = precision_recall_curve(y, p); out["pr"] = curve_points(rc[::-1], pr[::-1])
    q = pd.qcut(p, 10, duplicates="drop"); g = pd.DataFrame({"p": p, "y": y}).groupby(q, observed=True).mean()
    out["calibration"] = [[r(a_, 5), r(b_, 5)] for a_, b_ in zip(g["p"], g["y"])]
    prev = y.mean(); dca = []
    for t in np.linspace(0.001, 0.03, 30):
        pred = p >= t; tp = (pred & (y == 1)).sum(); fp = (pred & (y == 0)).sum(); n = len(y)
        dca.append([r(t, 4), r(tp / n - fp / n * t / (1 - t), 6), r(prev - (1 - prev) * t / (1 - t), 6)])
    out["dca"] = dca
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default="work"); ap.add_argument("--models", default="models")
    ap.add_argument("--out", default="out"); ap.add_argument("--test-year", type=int, default=2025)
    ap.add_argument("--map-years", default="2024,2025"); ap.add_argument("--names", default="")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    births = nc.clean(pd.read_parquet(Path(a.work) / "births_linked_sp.parquet"))
    meta = json.loads((Path(a.models) / "meta.json").read_text())
    models = {n: joblib.load(Path(a.models) / f"model_{n}.joblib") for n, _ in nc.MODELS_ORDER}

    years = [int(y) for y in a.map_years.split(",")]
    scored = births[births["ANONASC"].isin(years)].copy()
    for n, m in models.items():
        scored["p_" + n] = m["pipeline"].predict_proba(scored[nc.FEATURES])[:, 1]
        scored["c_" + n] = nc.apply_sigmoid(m["sigmoid"], scored["p_" + n].values)

    test = scored[scored["ANONASC"] == a.test_year]
    local = test[test["CODMUNNASC"] == nc.SP_CODE]; ext = test[test["CODMUNNASC"] != nc.SP_CODE]
    metrics = {"test_year": a.test_year, "models": {}}
    for n, m in models.items():
        thr = m["thresholds"]
        mm = {"label": LABELS[n], "params": meta["models"][n]["params"], "thresholds": {k: r(v, 5) for k, v in thr.items()},
              "local": evaluate(local["OBITO"].values, local["p_" + n].values, thr),
              "external": evaluate(ext["OBITO"].values, ext["p_" + n].values, thr),
              "external_sigmoid": {k: v for k, v in evaluate(ext["OBITO"].values, ext["c_" + n].values, thr, ci=False).items()
                                   if k in ("cal_intercept", "cal_slope", "scaled_brier", "expected")}}
        # per-municipality AUROC (>= 2 deaths), external + SP city as one municipality, like the paper
        aucs = []
        for code, g in test.groupby("CODMUNNASC"):
            if g["OBITO"].sum() >= 2 and g["OBITO"].sum() < len(g):
                aucs.append((code, roc_auc_score(g["OBITO"], g["p_" + n])))
        av = np.array([v for _, v in aucs])
        mm["per_muni"] = {"evaluable": len(aucs), "total": int(test["CODMUNNASC"].nunique()), "median": r(np.median(av)),
                          "q1": r(np.percentile(av, 25)), "q3": r(np.percentile(av, 75)),
                          "hist": np.histogram(av, bins=np.linspace(0.5, 1, 11))[0].tolist()}
        mm["muni_auc"] = {c: r(v, 3) for c, v in aucs}
        # fairness: sensitivity by maternal race (pooled Asian/Black/Brown/Indigenous vs White), education, age
        groups = {"race": (local["RACACORMAE"].isin([2, 3, 4, 5]), local["RACACORMAE"] == 1),
                  "education": (local["ESCMAE2010"].isin([0, 1, 2]), local["ESCMAE2010"].isin([3, 4, 5])),
                  "age": (local["IDADEMAE"] < 20, local["IDADEMAE"] >= 20)}
        fair = {}
        for gname, (g1, g0) in groups.items():
            fair[gname] = {}
            for k, t in thr.items():
                s1 = nc.counts_metrics(local.loc[g1, "OBITO"], local.loc[g1, "p_" + n], t)["sensitivity"]
                s0 = nc.counts_metrics(local.loc[g0, "OBITO"], local.loc[g0, "p_" + n], t)["sensitivity"]
                fair[gname][k] = {"group": r(s1), "reference": r(s0), "gap": r(s0 - s1)}
        mm["fairness"] = fair
        # detection by day of death at the max sens+spec point
        t = thr["max_sens_spec"]; tim = {}
        for w in ["<1 day", "1-7 days", "8-28 days"]:
            g = test[test["death_timing"] == w]
            tim[w] = {"deaths": int(len(g)), "detected": r((g["p_" + n] >= t).mean())}
        mm["timing"] = tim
        metrics["models"][n] = mm
        print(n, "local AUROC", mm["local"]["auroc"], "AUPRC", mm["local"]["auprc"], "| external AUROC", mm["external"]["auroc"],
              "| muni median", mm["per_muni"]["median"])

    # SHAP share of mean |SHAP| per predictor (sample of the local test set)
    try:
        import shap
        samp = local.sample(min(4000, len(local)), random_state=nc.SEED)
        for n, m in models.items():
            pipe = m["pipeline"]; pre = pipe.named_steps["preprocessor"]; Xs = pre.transform(samp[nc.FEATURES])
            names = pre.get_feature_names_out()
            mdl = pipe.named_steps["model"]
            if n == "logistic_regression":
                sv = (Xs - Xs.mean(0)) * mdl.coef_[0]
            else:
                sv = shap.TreeExplainer(mdl).shap_values(Xs)
                sv = sv[1] if isinstance(sv, list) else sv
            imp = pd.Series(np.abs(sv).mean(0), index=names)
            agg = {f: float(imp[[i for i in names if i.split("__")[1].startswith(f)]].sum()) for f in nc.FEATURES}
            tot = sum(agg.values())
            metrics["models"][n]["shap"] = {f: r(v / tot) for f, v in agg.items()}
    except Exception as e:  # noqa
        print("SHAP skipped:", e)

    # logistic regression weights, exported so the browser can run the exact fitted model
    lr = models["logistic_regression"]["pipeline"]; pre = lr.named_steps["preprocessor"]
    cont = pre.named_transformers_["continuous"]; cat = pre.named_transformers_["categorical"]
    metrics["lr_weights"] = {
        "intercept": float(lr.named_steps["model"].intercept_[0]),
        "coef": dict(zip(pre.get_feature_names_out(), map(float, lr.named_steps["model"].coef_[0]))),
        "median": dict(zip(nc.CONTINUOUS, map(float, cont.named_steps["fill_missing"].statistics_))),
        "mean": dict(zip(nc.CONTINUOUS, map(float, cont.named_steps["standardise"].mean_))),
        "scale": dict(zip(nc.CONTINUOUS, map(float, cont.named_steps["standardise"].scale_))),
        "categories": {c: list(map(str, cats)) for c, cats in zip(nc.CATEGORICAL, cat.named_steps["one_hot"].categories_)},
        "thresholds": {k: r(v, 5) for k, v in models["logistic_regression"]["thresholds"].items()}}

    # territory table: per municipality and year, by municipality of birth (occ, as in the paper)
    # and by mother's municipality of residence (res, SP residents only: covers all 645 municipalities)
    rows = {}
    for basis, col in (("occ", "CODMUNNASC"), ("res", "CODMUNRES")):
        part = scored if basis == "occ" else scored[scored["CODMUNRES"].astype(str).str[:2] == "35"]
        for (y, code), g in part.groupby(["ANONASC", col]):
            row = {"b": int(len(g)), "o": int(g["OBITO"].sum())}
            for n, m in models.items():
                row[n] = [r(g["p_" + n].sum(), 2), r(g["c_" + n].sum(), 2),
                          int((g["p_" + n] >= m["thresholds"]["max_sens_spec"]).sum()),
                          int((g["p_" + n] >= m["thresholds"]["fixed_sens_0.80"]).sum())]
            rows.setdefault(str(y), {}).setdefault(basis, {})[str(code)[:6]] = row
    names = json.loads(Path(a.names).read_text()) if a.names else {}
    link = pd.read_csv(Path(a.work) / "linkage_report.csv").to_dict("records")
    data = {"years": years, "test_year": a.test_year, "fields": ["expected", "expected_recal", "flag_maxss", "flag_fs80"],
            "mun": rows, "names": names}
    meta_out = {"cohorts": {k: meta[k] for k in ("train_years", "val_year", "n_train", "deaths_train", "n_val", "deaths_val", "evals", "folds")},
                "linkage": link, "test_year": a.test_year}
    (out / "territorios.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    (out / "metricas.json").write_text(json.dumps(metrics | {"meta": meta_out}, separators=(",", ":"), ensure_ascii=False))
    print("written", out)


if __name__ == "__main__":
    main()
