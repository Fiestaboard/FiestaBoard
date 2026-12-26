#!/usr/bin/env sh
# Regenerate the hashed Python locks from their version ranges:
#
#   requirements.in      -> requirements.txt      (installed by the Docker image)
#   requirements-dev.in  -> requirements-dev.txt  (installed next to it by CI)
#
# LOCAL EXECUTION: this utility script is meant to run on the host, but it
# installs nothing there. The resolver runs inside a throwaway
# python:3.15-slim container (the Docker image's Python), with uv in a
# temporary venv inside that container.
#
# The locks are universal: one resolution, with environment markers, that
# holds for every Python >= 3.11.5 (pyproject's requires-python) on every
# platform. So the same files serve the image (3.15 on linux/amd64 and
# linux/arm64) and CI (3.11). --generate-hashes records the sha256 of every
# published file for each pinned version, and `pip install --require-hashes`
# refuses anything the lock does not list.
#
# Dependabot (package-ecosystem "uv") re-runs the same `uv pip compile`
# command, reading its flags back from each lock's header, so keep the flags
# on the command line below. Do not hide them behind --custom-compile-command.
#
#   scripts/lock_python_deps.sh                            # re-lock, keeping pins
#   scripts/lock_python_deps.sh --upgrade                  # newest allowed everything
#   scripts/lock_python_deps.sh --upgrade-package fastapi  # newest allowed fastapi
#
# Extra arguments are passed to both `uv pip compile` calls.
set -eu

cd "$(dirname "$0")/.."

UV_VERSION=0.14.0

docker run --rm -v "$PWD":/src -w /src python:3.15-slim sh -euc '
  python -m venv /tmp/uv >/dev/null
  /tmp/uv/bin/pip install --quiet --disable-pip-version-check "uv=='"$UV_VERSION"'"
  export UV_NO_CACHE=1
  compile() {
    /tmp/uv/bin/uv pip compile --universal --python-version 3.11.5 --generate-hashes "$@" >/dev/null
  }
  compile --output-file=requirements.txt requirements.in "$@"
  # requirements-dev.in constrains itself to requirements.txt, so it must be
  # compiled second.
  compile --output-file=requirements-dev.txt requirements-dev.in "$@"
' lock "$@"
