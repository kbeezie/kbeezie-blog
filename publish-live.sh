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

npm run build

# Refuse to deploy a build that would block indexing or point off-domain.
if grep -rq "noindex, nofollow" out --include="*.html"; then
  echo "ABORT: noindex meta found in build output" >&2
  exit 1
fi
if grep -rq "bench.kbeezie.com" out --include="*.html" out/sitemap.xml; then
  echo "ABORT: bench.kbeezie.com still referenced in output" >&2
  exit 1
fi

# Positive check: the production origin must actually be present.
if ! grep -q "https://kbeezie.com/" out/sitemap.xml; then
  echo "ABORT: production origin missing from sitemap" >&2
  exit 1
fi

# Catch a single-slash URL (https:/kbeezie.com) that no negative check sees.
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
