#!/usr/bin/env python3
"""Build or inspect the output seed (plan D8). Used by the Dockerfile and tests.

    # Image build: fetch every pinned first-party output into the seed.
    python scripts/seed_outputs.py build --lock outputs.lock.json --dest /opt/fiestaboard/seed/outputs

    # Refresh compatible pins for review (never run during image builds).
    python scripts/seed_outputs.py refresh

    # Bumping a pin: print the tree digest of a checkout for the lock's
    # tree_sha256 (run it on a clean checkout of the new commit).
    python scripts/seed_outputs.py digest path/to/checkout

    # Validate the lockfile's shape without fetching anything.
    python scripts/seed_outputs.py check --lock outputs.lock.json

``build`` needs the network and runs at image build time only — FiestaBoard
never fetches the seed at runtime. It exits non-zero if any pinned commit
cannot be fetched or its tree does not match the lock, so a bad pin fails
the image build instead of shipping. The logic lives in
:mod:`src.outputs.seed`.
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.outputs.seed import LockError, _check_seed_manifest, _git, build_seed, load_lock, tree_digest  # noqa: E402
from src.plugins.sources import check_core_compatibility, output_api_refusal  # noqa: E402


def refresh_lock(path: Path) -> None:
    """Propose new pins without importing upstream code or changing the repository or API."""
    entries = load_lock(path)
    data = json.loads(path.read_text(encoding="utf-8"))
    changed = False
    for entry in entries.values():
        if not entry.loadable:
            continue
        with tempfile.TemporaryDirectory() as tmp:
            tree = Path(tmp)
            _git(tree, "clone", "--quiet", "--depth=1", "--no-tags", "--", entry.repository, ".")
            sha = _git(tree, "rev-parse", "HEAD")
            if sha == entry.commit:
                continue
            try:
                digest = tree_digest(tree)
                _check_seed_manifest(entry, tree)
                manifest = json.loads((tree / "manifest.json").read_text(encoding="utf-8"))
                reason = output_api_refusal(manifest) or check_core_compatibility(manifest).blocked_reason
                if reason:
                    raise LockError(reason)
            except LockError as exc:
                print(f"Keeping {entry.plugin_id} at {entry.commit}: {exc}")
                continue
            data["outputs"][entry.plugin_id].update(commit=sha, tree_sha256=digest)
            print(f"{entry.plugin_id}: {entry.commit} -> {sha}")
            changed = True
    if changed:
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="fetch the pinned trees into a seed directory")
    build.add_argument("--lock", type=Path, default=ROOT / "outputs.lock.json")
    build.add_argument("--dest", type=Path, required=True)
    refresh = sub.add_parser("refresh", help="refresh compatible output pins for review")
    refresh.add_argument("--lock", type=Path, default=ROOT / "outputs.lock.json")
    check = sub.add_parser("check", help="validate the lockfile")
    check.add_argument("--lock", type=Path, default=ROOT / "outputs.lock.json")
    digest = sub.add_parser("digest", help="print a tree's digest")
    digest.add_argument("path", type=Path)
    args = parser.parse_args(argv)

    try:
        if args.command == "build":
            entries = build_seed(args.lock, args.dest)
            for entry in entries.values():
                kind = "plugin" if entry.loadable else "data only"
                print(f"seeded {entry.plugin_id} @ {entry.commit} ({kind})")
        elif args.command == "refresh":
            refresh_lock(args.lock)
        elif args.command == "check":
            entries = load_lock(args.lock)
            print(f"{args.lock}: {len(entries)} pinned output(s) OK")
        else:
            print(tree_digest(args.path))
    except LockError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
