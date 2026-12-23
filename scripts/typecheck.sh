#!/usr/bin/env sh
set -eu

if find helper/src tests/helper -type f -name '*.ts' -print -quit 2>/dev/null | grep -q .; then
  tsc --noEmit
else
  echo "No TypeScript sources yet; skipping typecheck."
fi
