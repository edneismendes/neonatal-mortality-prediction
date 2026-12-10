# Security policy

## Supported versions

Only the latest version on `master` is supported.

## Reporting a vulnerability

Please **do not open a public issue**. Use [private vulnerability reporting](https://github.com/edneismendes/neonatal-mortality-prediction/security/advisories/new) instead, with steps to reproduce and the impact you see. You will get an answer within 7 days.

## Secrets

This project never stores keys in the repository. Azure Maps and Azure AI Foundry keys are read from environment variables. If you find a credential in the code or history, report it privately as above.
