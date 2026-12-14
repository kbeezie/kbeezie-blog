#!/bin/bash
set -euo pipefail

# Load deployment config from .env. Not committed — this is where the
# real DEPLOY_TARGET and GITHUB_TOKEN live.
if [[ ! -f .env ]]; then
  echo "Missing .env — copy .env.example to .env and fill it in." >&2
  exit 1
fi
set -a
source .env
set +a

rm -rf out

npm run build

if [[ ! -d out ]]; then
  echo "ABORT: build did not produce out/ (export mode off?)" >&2
  exit 1
fi
# Refuse to deploy a build that would block indexing or point off-domain.
if grep -rq "noindex, nofollow" out --include="*.html"; then
  echo "ABORT: noindex meta found in build output" >&2
  exit 1
fi
if grep -rq "bench.kbeezie.com" out --include="*.html" out/sitemap.xml; then
  echo "ABORT: bench.kbeezie.com still referenced in output" >&2
  exit 1
fi
if ! grep -q "https://kbeezie.com/" out/sitemap.xml; then
  echo "ABORT: production origin missing from sitemap" >&2
  exit 1
fi
if grep -rq "https:/kbeezie" out --include="*.html" out/sitemap.xml; then
  echo "ABORT: malformed single-slash URL in output" >&2
  exit 1
fi

: "${DEPLOY_TARGET:?set DEPLOY_TARGET in .env}"

rsync -av --delete \
  --exclude='uploads' \
  --exclude='abuseipdb-verification.html' \
  --exclude='BingSiteAuth.xml' \
  out/ \
  "$DEPLOY_TARGET"

# Sync the repo so GitHub reflects what just went live.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git add -A
  if ! git diff --cached --quiet; then
    git commit -m "${1:-Update site — $(date +%F)}"
    git push
  else
    echo "No git changes to commit."
  fi
else
  echo "Not a git repository — skipping git sync."
fi

echo "DEPLOYED — remember to reload nginx on the target."
