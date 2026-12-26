#!/usr/bin/env bash
# Fail if any PowerShell script contains non-ASCII bytes.
#
# Windows PowerShell 5.1 (the default shell on Windows) reads .ps1 files
# without a BOM as Windows-1252. UTF-8 symbols such as a check mark or a
# box-drawing line then decode into "smart quotes", which PowerShell treats
# as string delimiters, so the whole script fails to parse.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
status=0
while IFS= read -r -d '' f; do
  if LC_ALL=C grep -n -P '[^\x00-\x7F]' "$f"; then
    echo "::error file=$f::Non-ASCII characters break $f on Windows PowerShell 5.1. Use ASCII only."
    status=1
  fi
done < <(git ls-files -z '*.ps1')
exit $status
