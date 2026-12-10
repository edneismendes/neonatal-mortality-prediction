# Data and linkage

Source: OpenDataSUS (`https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/`), files `SINASC/csv/SINASC_<year>_csv.zip`, `SIM/csv/DO<yy>OPEN_csv.zip` (newest release of a year) and `SIM/csv/Mortalidade_Geral_<year>_csv.zip`.

Births: every SINASC record whose municipality of birth starts with `35`. Deaths: SIM records with `IDADE <= 228` (death within 28 days), national file.

Linkage passes (each on what earlier passes left, 1:1 unique keys only):

| Pass | Key |
|---|---|
| P1 | birth date, sex, residence, weight, mother's age, gestational weeks |
| P2 | birth date, sex, residence, weight, mother's age |
| P3 | birth date, sex, residence, weight |
| P4 | birth date, sex, residence, mother's age, gestational weeks |
| P5 | birth date, residence, weight, mother's age |

Build of 2026-12-08: 86.4% of SP-resident neonatal deaths (2022–2025 births) matched.
