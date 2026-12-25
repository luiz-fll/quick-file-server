#!/usr/bin/env sh
set -eu

if find helper/src tests/helper -type f -name '*.ts' -print -quit 2>/dev/null | grep -q .; then
  tsc --noEmit
else
  echo "No TypeScript sources yet; skipping typecheck."
fi

if find helper/web/src -type f \( -name '*.ts' -o -name '*.tsx' \) -print -quit 2>/dev/null | grep -q .; then
  tsc --noEmit -p helper/web/tsconfig.json
else
  echo "No browser UI TypeScript sources yet; skipping web typecheck."
fi
