# Contributing

Thanks for your interest in **neonatal-mortality-prediction**. Contributions of any size are welcome: bug reports, docs, data fixes and code.

## How changes land

- `master` is protected. Nobody pushes to it directly; every change goes through a pull request.
- Each pull request needs the maintainer's approval ([@edneismendes](https://github.com/edneismendes), listed in `.github/CODEOWNERS`) before it can be merged.

## Workflow

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Fork the repository and create a branch from `master` (`fix/short-name` or `feat/short-name`).
3. Make your change and test it in a browser.
4. Open a pull request against `master` and fill in the template.

## Guidelines

- Keep pull requests focused on one change.
- Write clear commit messages in English (for example `fix(map): keep the legend visible on small screens`).
- Never commit keys, tokens or `local.settings.json`. Configuration goes in environment variables.
- Data must stay aggregated and public. Do not add records that could identify a person.

By contributing, you agree that your work is released under the [MIT License](LICENSE) and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
