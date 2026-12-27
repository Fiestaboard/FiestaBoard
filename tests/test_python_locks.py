"""The hashed Python locks must still satisfy the ranges they were compiled from.

``pip install --require-hashes`` guarantees the image and CI install exactly
what ``requirements.txt`` / ``requirements-dev.txt`` list. It says nothing
about whether those locks still match ``requirements.in`` /
``requirements-dev.in``. Raise a floor in an ``.in`` file (a security bump,
say) and forget ``scripts/lock_python_deps.sh``, and CI stays green on the old
lock while the image ships the old version. These checks catch that, offline,
from the files alone.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name
from packaging.version import Version

REPO_ROOT = Path(__file__).resolve().parent.parent

#: (ranges file, lock compiled from it)
PAIRS = (
    ("requirements.in", "requirements.txt"),
    ("requirements-dev.in", "requirements-dev.txt"),
)

#: A lock entry: ``name==version`` at the start of a line, optionally followed
#: by ``; markers`` and the ``\\`` that continues onto the hash lines.
_PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;\\]+)", re.MULTILINE)


def _ranges(name: str) -> list[Requirement]:
    requirements = []
    for line in (REPO_ROOT / name).read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.startswith("-"):  # -c / -r are options, not requirements
            continue
        requirements.append(Requirement(line))
    return requirements


def _pins(name: str) -> dict[str, list[Version]]:
    """Canonical name -> every version the lock pins (more than one when the
    universal lock forks on an environment marker)."""
    pins: dict[str, list[Version]] = {}
    for package, version in _PIN.findall((REPO_ROOT / name).read_text(encoding="utf-8")):
        pins.setdefault(canonicalize_name(package), []).append(Version(version))
    return pins


@pytest.mark.parametrize(("ranges_file", "lock_file"), PAIRS)
def test_every_declared_requirement_is_locked_inside_its_range(ranges_file, lock_file):
    pins = _pins(lock_file)
    problems = []
    for requirement in _ranges(ranges_file):
        locked = pins.get(canonicalize_name(requirement.name))
        if not locked:
            problems.append(f"{requirement} is not pinned in {lock_file}")
            continue
        outside = [str(v) for v in locked if not requirement.specifier.contains(v, prereleases=True)]
        if outside:
            problems.append(f"{requirement}: {lock_file} pins {', '.join(outside)}")
    assert not problems, (
        f"{lock_file} is stale against {ranges_file}; run scripts/lock_python_deps.sh:\n  " + "\n  ".join(problems)
    )


@pytest.mark.parametrize(("ranges_file", "lock_file"), PAIRS)
def test_the_lock_header_keeps_the_flags_dependabot_reads_back(ranges_file, lock_file):
    """Dependabot's uv updater rebuilds the compile command from this header.

    Lose ``--universal`` and its next bump resolves for one interpreter only;
    lose ``--python-version 3.11.5`` and it targets whatever Python it runs.
    """
    header = (REPO_ROOT / lock_file).read_text(encoding="utf-8").splitlines()[:2]
    command = header[1].lstrip("# ").split()
    assert command[:3] == ["uv", "pip", "compile"], header
    for flag in ("--universal", "--generate-hashes", f"--output-file={lock_file}", ranges_file):
        assert flag in command, f"{lock_file} header lost {flag!r}: {header[1]}"
    assert command[command.index("--python-version") + 1] == "3.11.5", header[1]


@pytest.mark.parametrize("lock_file", [lock for _, lock in PAIRS])
def test_every_locked_package_carries_a_hash(lock_file):
    """``--require-hashes`` refuses the whole install if one entry lacks a hash."""
    text = (REPO_ROOT / lock_file).read_text(encoding="utf-8")
    entries = re.split(r"\n(?=[A-Za-z0-9])", text.split("\n", 2)[2])
    unhashed = [e.split()[0] for e in entries if _PIN.match(e) and "--hash=sha256:" not in e]
    assert not unhashed, f"{lock_file} entries without hashes: {unhashed}"
