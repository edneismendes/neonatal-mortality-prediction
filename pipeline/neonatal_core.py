"""Shared definitions: predictors, cleaning rules, model pipelines and metrics.

Re-implements the published recipe of Furtado et al. (2027), Annals of Epidemiology 125:110322
(code: github.com/labdaps/neonatal_mortality_transportability): the same eight predictors, cleaning rules,
preprocessing, four models, Hyperopt search space, seed 42, three operating points and calibrators.
"""
import numpy as np
import pandas as pd

SEED = 42
SP_CODE = "355030"
CONTINUOUS = ["IDADEMAE", "PESO", "SEMAGESTAC", "APGAR1", "APGAR5"]
CATEGORICAL = ["LOCNASC", "IDANOMAL", "PARTO"]
FEATURES = CONTINUOUS + CATEGORICAL
SUBGROUP_VARS = ["RACACORMAE", "ESCMAE2010"]
MODELS_ORDER = [("catboost", "CatBoost"), ("xgboost", "XGBoost"),
                ("lightgbm", "LightGBM"), ("logistic_regression", "Logistic regression")]
UNKNOWN_CODES = [("PARTO", 9), ("IDANOMAL", 9), ("APGAR5", 99), ("APGAR1", 99),
                 ("LOCNASC", 9), ("LOCNASC", 4), ("IDADEMAE", 99), ("ESCMAE2010", 9), ("RACACORMAE", 9)]


def clean(df):
    """Paper rules: singleton births, neonatal window, unknown codes and out-of-range values to missing."""
    df = df.copy()
    for c in FEATURES + SUBGROUP_VARS + ["GRAVIDEZ"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df = df[df["GRAVIDEZ"] == 1]
    df = df[(df["IDADE"].isna()) | (df["IDADE"] <= 228)]
    for c, v in UNKNOWN_CODES:
        df[c] = df[c].replace(v, np.nan)
    df.loc[~df["PESO"].between(250, 5500), "PESO"] = np.nan
    df.loc[~df["SEMAGESTAC"].between(15, 45), "SEMAGESTAC"] = np.nan
    df["death_timing"] = np.select([df["IDADE"] < 201, df["IDADE"].between(201, 207), df["IDADE"].between(208, 228)],
                                   ["<1 day", "1-7 days", "8-28 days"], default="")
    return df.reset_index(drop=True)


def search_spaces():
    from hyperopt import hp
    return {
        "xgboost": {"n_estimators": hp.choice("xgb_n", [100, 150, 200, 250, 300]),
                    "max_depth": hp.choice("xgb_d", [3, 4, 5, 6, 7, 8]),
                    "learning_rate": hp.uniform("xgb_lr", 0.01, 0.3),
                    "subsample": hp.uniform("xgb_ss", 0.5, 1.0),
                    "colsample_bytree": hp.uniform("xgb_cs", 0.5, 1.0),
                    "min_child_weight": hp.choice("xgb_mcw", [1, 3, 5, 10]),
                    "reg_lambda": hp.uniform("xgb_l2", 0.0, 5.0)},
        "lightgbm": {"n_estimators": hp.choice("lgb_n", [100, 150, 200, 250, 300]),
                     "num_leaves": hp.choice("lgb_nl", [15, 31, 63, 127]),
                     "learning_rate": hp.uniform("lgb_lr", 0.01, 0.3),
                     "min_child_samples": hp.choice("lgb_mcs", [20, 50, 100, 200]),
                     "colsample_bytree": hp.uniform("lgb_cs", 0.5, 1.0),
                     "reg_lambda": hp.uniform("lgb_l2", 0.0, 5.0)},
        "catboost": {"iterations": hp.choice("cat_it", [100, 150, 200, 250, 300, 1000]),
                     "depth": hp.choice("cat_d", [4, 5, 6, 7, 8]),
                     "learning_rate": hp.uniform("cat_lr", 0.01, 0.3),
                     "l2_leaf_reg": hp.quniform("cat_l2", 1, 10, 1),
                     "border_count": hp.choice("cat_bc", [32, 64, 128, 254])},
    }


def make_model(name, params, seed=SEED):
    if name == "xgboost":
        from xgboost import XGBClassifier
        return XGBClassifier(**params, objective="binary:logistic", n_jobs=-1, random_state=seed, tree_method="hist")
    if name == "lightgbm":
        import lightgbm as lgb
        return lgb.LGBMClassifier(**params, n_jobs=-1, random_state=seed, deterministic=True,
                                  force_row_wise=True, verbose=-1)
    if name == "catboost":
        from catboost import CatBoostClassifier
        p = dict(params)
        if "l2_leaf_reg" in p:
            p["l2_leaf_reg"] = float(p["l2_leaf_reg"])
        return CatBoostClassifier(**p, random_seed=seed, thread_count=-1, verbose=False, allow_writing_files=False)
    if name == "logistic_regression":
        from sklearn.linear_model import LogisticRegression
        return LogisticRegression(penalty=None, solver="lbfgs", max_iter=5000, random_state=seed)
    raise ValueError(name)


def _to_text(frame):
    frame = pd.DataFrame(frame)
    return frame.apply(lambda col: col.map(lambda v: np.nan if pd.isna(v) else str(int(v)) if float(v).is_integer() else str(v)))


def make_pipeline(name, params, seed=SEED):
    from sklearn.compose import ColumnTransformer
    from sklearn.pipeline import Pipeline
    from sklearn.impute import SimpleImputer
    from sklearn.preprocessing import StandardScaler, OneHotEncoder, FunctionTransformer
    cont = Pipeline([("fill_missing", SimpleImputer(strategy="median")), ("standardise", StandardScaler())])
    cat = Pipeline([("as_text", FunctionTransformer(_to_text, feature_names_out="one-to-one")),
                    ("fill_missing", SimpleImputer(strategy="constant", fill_value="Missing")),
                    ("one_hot", OneHotEncoder(handle_unknown="ignore", sparse_output=False))])
    pre = ColumnTransformer([("continuous", cont, CONTINUOUS), ("categorical", cat, CATEGORICAL)], remainder="drop")
    return Pipeline([("preprocessor", pre), ("model", make_model(name, params, seed))])


def tune(name, X, y, n_evals=100, n_folds=10, seed=SEED, log=print):
    from hyperopt import fmin, tpe, Trials, space_eval
    from sklearn.model_selection import StratifiedKFold, cross_val_score
    space = search_spaces()[name]
    folds = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=seed)
    def objective(params):
        f1 = cross_val_score(make_pipeline(name, params, seed), X, y, cv=folds, scoring="f1", n_jobs=1).mean()
        log(f"  {name} F1={f1:.4f} {params}")
        return 1 - f1
    trials = Trials()
    best = fmin(objective, space=space, algo=tpe.suggest, max_evals=n_evals, trials=trials,
                rstate=np.random.default_rng(seed), show_progressbar=False)
    return space_eval(space, best), 1 - min(trials.losses())


# ---------------------------------------------------------------- metrics
def operating_points(y, p, target=0.80):
    from sklearn.metrics import roc_curve
    fpr, tpr, thr = roc_curve(y, p)
    youden = float(thr[np.argmax(tpr - fpr)])
    reach = np.where(tpr >= target)[0]
    fixed = float(thr[reach[0]]) if len(reach) else float(thr[-1])
    return {"default_0.5": 0.5, "max_sens_spec": youden, "fixed_sens_0.80": fixed}


def counts_metrics(y, p, t):
    y = np.asarray(y).astype(int); pred = (np.asarray(p) >= t).astype(int)
    tp = int(((pred == 1) & (y == 1)).sum()); fp = int(((pred == 1) & (y == 0)).sum())
    fn = int(((pred == 0) & (y == 1)).sum()); tn = int(((pred == 0) & (y == 0)).sum())
    sens = tp / (tp + fn) if tp + fn else np.nan; spec = tn / (tn + fp) if tn + fp else np.nan
    ppv = tp / (tp + fp) if tp + fp else np.nan; npv = tn / (tn + fn) if tn + fn else np.nan
    f1 = 2 * ppv * sens / (ppv + sens) if (tp and (ppv + sens) > 0) else 0.0
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "sensitivity": sens, "specificity": spec, "ppv": ppv,
            "npv": npv, "f1": f1, "balanced_accuracy": np.nanmean([sens, spec]), "flagged": (tp + fp) / len(y)}




def cal_int_slope(y, p):
    y = np.asarray(y, float); p = np.clip(np.asarray(p, float), 1e-8, 1 - 1e-8); lg = np.log(p / (1 - p))
    a = 0.0
    for _ in range(100):
        q = 1 / (1 + np.exp(-(a + lg))); h = (q * (1 - q)).sum(); s = (y - q).sum() / h; a += s
        if abs(s) < 1e-10: break
    b0, b1 = 0.0, 1.0
    for _ in range(100):
        q = 1 / (1 + np.exp(-(b0 + b1 * lg))); w = q * (1 - q); r = y - q
        H = np.array([[w.sum(), (w * lg).sum()], [(w * lg).sum(), (w * lg * lg).sum()]])
        d = np.linalg.solve(H, np.array([r.sum(), (lg * r).sum()])); b0 += d[0]; b1 += d[1]
        if np.abs(d).max() < 1e-10: break
    return float(a), float(b1)


def scaled_brier(y, p):
    y = np.asarray(y, float); p = np.asarray(p, float); prev = y.mean()
    return float(1 - ((p - y) ** 2).mean() / ((prev - y) ** 2).mean())


def fit_sigmoid(p, y):
    from sklearn.linear_model import LogisticRegression
    p = np.clip(p, 1e-6, 1 - 1e-6); return LogisticRegression().fit(np.log(p / (1 - p)).reshape(-1, 1), y)


def apply_sigmoid(cal, p):
    p = np.clip(p, 1e-6, 1 - 1e-6); return cal.predict_proba(np.log(p / (1 - p)).reshape(-1, 1))[:, 1]
