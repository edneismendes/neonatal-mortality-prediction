# Models

Predictors: mother's age, birth weight, gestational weeks, Apgar 1 and 5 (continuous: median imputation + standardisation); place of birth, congenital anomaly, mode of delivery (categorical: "Missing" category + one-hot).

Models: CatBoost, XGBoost, LightGBM (Hyperopt TPE on cross-validated F1, seed 42, search space of Table S3) and unpenalised logistic regression.

Operating points (validation year): 0.5, max sensitivity + specificity (Youden), first threshold reaching sensitivity 0.80. Sigmoid calibrator fitted on the validation year.

Hyperparameters of the demo build: see `pipeline/models_meta.json`.
