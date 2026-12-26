# Contributing to FiestaBoard

Thank you for your interest in contributing to FiestaBoard. This document explains how to propose changes via branches and pull requests, and how we develop and test.

## Table of contents

- [Getting started](#getting-started)
- [Development workflow](#development-workflow)
- [Submitting changes](#submitting-changes)
- [Unsupervised and automated pull requests](#unsupervised-and-automated-pull-requests)
- [Code and documentation standards](#code-and-documentation-standards)
- [Plugins](#plugins)
- [Security](#security)

---

## Getting started

- **Set up your environment**: See [Local Development](./docs/internal/setup/LOCAL_DEVELOPMENT.md) for Docker-based development. We use Docker for all development and testing. Please do not run the API or web UI directly on the host.
- **Explore the project**: The [README](./README.md) describes features, plugins, and quick start. Core code lives in `src/`; each integration is a plugin under `plugins/`.

---

## Development workflow

### 1. Create a new branch

Do your work on a branch instead of `main`:

```bash
# Update your local main
git fetch origin
git checkout main
git pull origin main

# Create a branch with a descriptive name
git checkout -b feat-add-thing      # for new features
git checkout -b fix-bug-description # for bug fixes
git checkout -b docs-update-readme  # for documentation
```

**Branch naming:** Prefer prefixes like `feat-`, `fix-`, or `docs-` so intent is clear. For new plugins, use e.g. `feat-plugin-name`.

### 2. Make your changes

- Edit code and docs on your branch.
- For API/web changes, use the dev stack so code is mounted and reloads:

  ```bash
  docker compose -f docker-compose.dev.yml up
  ```

- Run tests before opening a PR (see [Run tests locally](#3-run-tests-locally)).

### 3. Run tests locally

All tests run inside Docker:

```bash
# Start the dev environment
docker compose -f docker-compose.dev.yml up -d

# Platform/API tests
docker compose -f docker-compose.dev.yml exec fiestaboard pytest

# Web UI tests (runs in a one-shot container with the test profile)
docker compose -f docker-compose.dev.yml --profile test run --rm web sh -c "npm ci --legacy-peer-deps && npm test"

# Plugin validation (if you changed plugins)
docker compose -f docker-compose.dev.yml exec fiestaboard python scripts/validate_plugins.py --verbose

# Plugin tests (if you changed a specific plugin)
docker compose -f docker-compose.dev.yml exec fiestaboard python scripts/run_plugin_tests.py --plugin=my_plugin
```

CI runs on push/PR; make sure the same commands (or their CI equivalents) pass locally.

### 4. Change Python dependencies

Python dependencies live in two layers:

| File | What it holds | Who installs it |
|------|---------------|-----------------|
| `requirements.in` | Version ranges for runtime packages | Nobody: it is the lock's input |
| `requirements-dev.in` | Ranges for test and lint tools | Nobody: it is the lock's input |
| `requirements.txt` | Every runtime package, pinned and hashed | The Docker image, CI |
| `requirements-dev.txt` | Every dev package, pinned and hashed, held to `requirements.txt` | CI, the dev container |

The `.txt` files are generated. Never edit them by hand. They are installed with `pip install --require-hashes`, so a build installs only what the lock lists. The locks are universal: one resolution whose environment markers cover every Python from 3.11.5 (CI runs 3.11) to 3.15 (the image) on linux/amd64 and linux/arm64. Where a package has no release that suits both ends, the lock forks on Python version. Today `numpy` and `rpds-py` are pinned to older releases below 3.12, so CI on 3.11 tests those two at different versions from the ones the image ships. Search the lock for `python_full_version` to see the current forks.

To add, remove, or change a dependency, edit `requirements.in` or `requirements-dev.in`, then regenerate both locks:

```bash
# Re-lock, keeping every existing pin that still fits the ranges
scripts/lock_python_deps.sh

# Move one package to the newest version the ranges allow
scripts/lock_python_deps.sh --upgrade-package fastapi

# Move every package to the newest allowed version
scripts/lock_python_deps.sh --upgrade
```

The script runs the resolver (uv) inside a throwaway `python:3.15-slim` container, so it installs nothing on your machine. Commit the `.in` and `.txt` changes together, rebuild the image, and run the full test suite. Dependabot (the `uv` ecosystem) opens weekly PRs that bump the locks with the same `uv pip compile` command, which it reads back from each lock's header.

`tests/test_python_locks.py` fails when a lock no longer satisfies its `.in` file, for example after you raise a floor in `requirements.in` without re-locking. It also fails when a lock header loses a compile flag or an entry has no hash.

Known behaviour: Dependabot compiles each `.in` file on its own. `requirements-dev.in` is constrained to `requirements.txt` (`-c requirements.txt`), and a few packages, such as `typing-extensions`, are pinned in both locks. So a Dependabot PR can move a shared package in `requirements.txt` and leave `requirements-dev.txt` on the old pin. CI then fails loudly at install time with conflicting pins. To fix it, check out the Dependabot branch, run `scripts/lock_python_deps.sh`, and push the result. Dependabot also reads `.github/dependabot.yml` only from the default branch, so this setup takes effect once it reaches `main`.

---

## Submitting changes

### Unsupervised and automated pull requests

**These are not allowed.** Pull requests must reflect **real work you understand and have reviewed**. Submissions that are effectively unsupervised—such as fully automated output from a language model or other tool pointed at an issue with little or no human verification, copy-paste churn, or similarly low-effort “drive-by” changes—are not acceptable contributions. They often introduce incorrect or harmful changes and consume maintainer time.

If you open PRs of that nature, we may **close them without merge** and **ban your account from this repository permanently**, including for repeat or coordinated spam of this kind.

### 1. Open a pull request

- **Target branch**: Open your PR against `main`.
- **Changeset**: If your PR changes what ships (app code, plugins, the web UI,
  the image), run `npx changeset`, pick `patch`/`minor`/`major`, write one
  user-facing line, and commit the file it creates. CI's **Release guards**
  check fails without one. Changes that release nothing need none. See
  [Releasing](./docs/internal/development/RELEASING.md).
- **Release channels**: `main` ships stable releases. `alpha` ships `-beta.N`
  prereleases; target it only for work that is meant for the beta channel.
- **Description**: Explain what changed and why. Reference any related issues.
- **Scope**: Keep the PR focused. One feature or fix per PR is easier to review.

### 2. Squash your commits

We ask that each PR be **one logical change** and, when merging, that it be **squashed into a single commit**. You can do this in either of these ways:

**Option A – Squash before pushing (recommended)**  
Keep a clean history on your branch by squashing locally before opening (or updating) the PR:

```bash
# If you have 3 commits to squash into one (adjust count as needed)
git rebase -i HEAD~3
# In the editor: leave the first line as "pick", change the rest to "squash" (or "s")
# Save and close; edit the final commit message if needed
git push --force-with-lease origin feat-add-thing
```

**Option B – Let the maintainer squash**  
If the repo is set to “Squash and merge” on GitHub, the maintainer can squash when merging. You can still tidy your branch with Option A if you prefer.

### 3. After your PR is merged

- Delete your branch (or it may be auto-deleted).
- Pull the latest `main` before starting your next branch.

---

## Code and documentation standards

- **Docker-first**: Do not run `python -m src.api_server` or `npm run dev` on the host. Use `docker compose` as in [Local Development](./docs/internal/setup/LOCAL_DEVELOPMENT.md).
- **No secrets**: Never commit `.env`, API keys, or real credentials. Use `env.example` and placeholders in docs.
- **Privacy**: Do not use real personal data (addresses, coordinates, phone numbers, etc.) in code, tests, or docs. Use generic examples (e.g. `example@example.com`, well-known public coordinates).
- **Python**: The project uses pylint (see `.pylintrc`) and expects platform tests to pass. New platform code should be covered by tests.
- **Accessibility**: FiestaBoard aims to meet [WCAG 2.2 Level AAA](https://www.w3.org/TR/WCAG22/). All UI changes should maintain or improve accessibility — use semantic HTML, provide text alternatives for images, ensure sufficient color contrast, and support keyboard navigation. See the [Accessibility reference](https://fiestaboard.app/docs/reference/accessibility) for details.
- **Temporary files**: Do not leave temporary markdown or implementation notes in the repo root. Put lasting docs in `docs/` or the right plugin/docs folder.

---

## Plugins

- **Adding a new plugin**: Use a **feature branch** (e.g. `feat-my-plugin`). Follow the [Plugin Development Guide](./docs/internal/development/PLUGIN_DEVELOPMENT.md): copy `plugins/_template`, implement the plugin, add tests (≥80% coverage), and add the plugin to the “Available Plugins” list in the main [README](./README.md).
- **Changing an existing plugin**: Use a branch (e.g. `fix-weather-api` or `feat-plugin-name-feature`). Update the plugin’s own README and docs; update the main README only when adding a *new* plugin.

---

## Security

If you discover a security issue, do **not** open a public issue. See [SECURITY.md](./SECURITY.md) for how to report it.

---

## Questions?

- Open a [GitHub issue](https://github.com/Fiestaboard/FiestaBoard/issues) or chat in [Discord](https://discord.gg/2GAqKnRF6h) for general questions.
- For bugs or feature ideas, use the issue tracker and keep one topic per issue.

Thanks for contributing.
