#!/usr/bin/env bash
# Full deployment: build assets → package Lambdas → upload assets → seed the
# listings document if there is none → deploy stack → warm the renderer →
# refresh listings
#
# First deploy:   ./deploy.sh --guided
# Subsequent:     ./deploy.sh
#
# The sources' secrets and the TMDb API key come from AWS Systems Manager
# Parameter Store, so they are not passed at deploy time.
#
# No CloudFront invalidation: pages are never cached at the edge, and asset
# names change with their content.
set -euo pipefail

STACK=$(python3 -c "import tomllib; d=tomllib.load(open('samconfig.toml','rb')); print(d['default']['deploy']['parameters']['stack_name'])" 2>/dev/null \
  || { echo "ERROR: could not read stack_name from samconfig.toml"; exit 1; })
GUIDED=${1:-""}

AWS_ERROR=$(mktemp)
trap 'rm -f "$AWS_ERROR"' EXIT

# Empty when the stack doesn't exist yet (a first deploy); any other failure,
# such as expired credentials or throttling, stops the deploy.
stack_output() {
  local value
  if ! value=$(aws cloudformation describe-stacks --stack-name "$STACK" \
      --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
      --output text 2>"$AWS_ERROR"); then
    grep -q "does not exist" "$AWS_ERROR" && return 0
    echo "ERROR: could not read stack $STACK: $(cat "$AWS_ERROR")" >&2
    return 1
  fi
  [ "$value" = "None" ] || echo "$value"
}

stack_resource() {
  aws cloudformation describe-stack-resource --stack-name "$STACK" \
    --logical-resource-id "$1" \
    --query "StackResourceDetail.PhysicalResourceId" \
    --output text
}

# Never --delete under assets/: a page rendered before the deploy may still
# fetch an old hashed file (a font, say) after it. Old files cost next to nothing.
upload_static() {
  aws s3 sync dist/site/assets/ "s3://$1/assets/" \
    --cache-control "public, max-age=31536000, immutable"
  aws s3 sync dist/site/errors/ "s3://$1/errors/" --delete \
    --cache-control "no-store"
}

ssm_parameter() {
  aws ssm get-parameter --name "/barcelona-movie-db/$1" --with-decryption \
    --query Parameter.Value --output text
}

# The renderer answers 503 until it has read a document, and the deploy makes
# it the site's origin before the forced refresh can write one. So when the
# cache bucket has none, a local run against the live sources writes it, and
# the state the next refresh continues from, before the renderer goes live.
# On a first deploy it runs after the stack exists, and $2 is "deployed".
ensure_document() {
  local bucket=$1 consequence="the renderer would have no document, so nothing was deployed"
  if [ "${2:-}" = "deployed" ]; then
    consequence="the stack is deployed, and the renderer answers 503 until a refresh writes a document"
  fi
  if aws s3api head-object --bucket "$bucket" --key v2/listings.json >/dev/null 2>"$AWS_ERROR"; then
    echo "    v2/listings.json is in place"
    return 0
  fi
  grep -q "(404)" "$AWS_ERROR" \
    || { echo "ERROR: could not check for v2/listings.json: $(cat "$AWS_ERROR")"; exit 1; }
  echo "    no v2/listings.json yet: seeding it from a local refresh (about 2 min)"
  seed_document "$bucket" \
    || { echo "ERROR: seeding v2/listings.json failed; $consequence"; exit 1; }
}

# Runs in a condition, so set -e is off: each step checks its own status.
seed_document() {
  local bucket=$1 dir tmdb feed secondary
  dir=$(mktemp -d)
  # The secrets the refresh Lambda reads, from the same parameters.
  tmdb=$(ssm_parameter tmdb-api-key) || return 1
  feed=$(ssm_parameter listings-feed-url) || return 1
  secondary=$(ssm_parameter secondary-listings-url) || return 1
  [ -n "$tmdb" ] && [ -n "$feed" ] && [ -n "$secondary" ] \
    || { echo "    an SSM parameter under /barcelona-movie-db/ is empty"; return 1; }
  TMDB_API_KEY=$tmdb LISTINGS_FEED_URL=$feed SECONDARY_LISTINGS_URL=$secondary \
    npm run --silent refresh:local -- --out "$dir/listings.json" --state-out "$dir/state.json" \
    2>"$dir/refresh.log" \
    || { echo "    the local refresh failed; its log is $dir/refresh.log"; return 1; }
  # refresh:local writes only a document that passes the schema; this checks
  # it lists something and that the state belongs to it.
  python3 - "$dir/listings.json" "$dir/state.json" <<'PY' || return 1
import json, sys
listings, state = (json.load(open(path)) for path in sys.argv[1:3])
showing = [film for film in listings["films"] if film["showings"]]
if not showing:
    sys.exit("    the seeded document has no showings")
if state.get("generated_at") != listings["generated_at"]:
    sys.exit("    the seeded state isn't stamped for the document")
print(f"    seeded document: {len(showing)} films showing")
PY
  # The refresh's order: the state, then the document.
  aws s3 cp "$dir/state.json" "s3://$bucket/v2/state.json" \
    --content-type application/json --only-show-errors || return 1
  aws s3 cp "$dir/listings.json" "s3://$bucket/v2/listings.json" \
    --content-type application/json --only-show-errors || return 1
  rm -rf "$dir"
}

echo "==> 0/7 Validate SAM template"
sam validate

echo "==> 1/7 Build assets and the error page (npm run build → dist/site/)"
npm run build
git diff --quiet HEAD -- app/render/assets.json \
  || { echo "ERROR: the build changed app/render/assets.json; commit it, then deploy again"; exit 1; }

[ -f dist/site/errors/5xx.html ] || { echo "ERROR: dist/site/errors/5xx.html not found — build may have failed"; exit 1; }
[ -n "$(ls -A dist/site/assets 2>/dev/null)" ] || { echo "ERROR: dist/site/assets/ is empty — build may have failed"; exit 1; }

echo "==> 2/7 SAM build (package Lambdas)"
sam build

# Smoke-test the built packages before deploying: a missing module in the
# Makefile copy list breaks `import app` at runtime and takes the Lambda down.
echo "    verifying built package imports app..."
( cd .aws-sam/build/ApiFunction && python -c "import app" ) \
  || { echo "ERROR: built Lambda package cannot import app — check Makefile copy list"; exit 1; }
for function in RenderFunction RefreshFunction; do
  [ -f ".aws-sam/build/$function/handler.mjs" ] \
    || { echo "ERROR: $function package has no handler.mjs — check its esbuild Metadata"; exit 1; }
done

# Before the deploy, so the new renderer never links an asset that isn't there yet.
echo "==> 3/7 Upload assets and the error page"
BUCKET=$(stack_output FrontendBucketName)
CACHE_BUCKET=$(stack_output CacheBucketName)
if [ -n "$BUCKET" ]; then
  upload_static "$BUCKET"
else
  echo "    no stack yet — uploading after the deploy"
fi

echo "==> 4/7 Check for the listings document"
if [ -n "$CACHE_BUCKET" ]; then
  ensure_document "$CACHE_BUCKET"
else
  echo "    no stack yet — checking after the deploy"
fi

echo "==> 5/7 SAM deploy"
# A CLI --parameter-overrides flag REPLACES samconfig.toml's parameter_overrides
# rather than merging with it, so re-read the saved overrides and pass them on.
OVERRIDES=()
while IFS= read -r -d '' token; do
  OVERRIDES+=("$token")
done < <(python3 -c "
import shlex, sys, tomllib
RETIRED_PARAMETERS = {'ApiOriginVerifyToken', 'CacheTtlHours', 'CloudFrontDistributionId', 'CloudFrontDomainName', 'ScheduleExpression'}
s = tomllib.load(open('samconfig.toml','rb'))['default']['deploy']['parameters'].get('parameter_overrides','')
# sam joins the argv tokens and re-splits on whitespace, so values containing
# spaces (e.g. 'rate(12 hours)') must carry their own quotes.
# Each token is NUL-terminated (not NUL-joined): bash's 'read -d \"\"' returns
# nonzero at EOF, so a final token without a trailing NUL would be dropped.
for tok in shlex.split(s):
    key, _, value = tok.partition('=')
    # Parameters the template no longer declares: skip them so a stale
    # samconfig.toml entry doesn't fail the deploy with an unknown parameter.
    if key in RETIRED_PARAMETERS:
        continue
    sys.stdout.write(f'{key}=\"{value}\"\0')
")

if [ "$GUIDED" = "--guided" ]; then
  sam deploy --guided
else
  sam deploy --parameter-overrides "${OVERRIDES[@]}"
fi

if [ -z "$BUCKET" ]; then
  BUCKET=$(stack_output FrontendBucketName)
  [ -n "$BUCKET" ] || { echo "ERROR: FrontendBucketName not found in stack outputs"; exit 1; }
  echo "    uploading assets and the error page"
  upload_static "$BUCKET"
fi
if [ -z "$CACHE_BUCKET" ]; then
  CACHE_BUCKET=$(stack_output CacheBucketName)
  [ -n "$CACHE_BUCKET" ] || { echo "ERROR: CacheBucketName not found in stack outputs"; exit 1; }
  ensure_document "$CACHE_BUCKET" deployed
fi

# Before the refresh: it's quicker, and a bundle that can't load or a document
# it can't read fails here rather than on the first visit.
echo "==> 6/7 Warm the renderer"
RENDER_ERROR=$(aws lambda invoke \
  --function-name "$(stack_resource RenderFunction)" \
  --payload '{"source":"warm"}' \
  --cli-binary-format raw-in-base64-out \
  --query FunctionError --output text \
  /tmp/barcelona-render-response.json)
[ "$RENDER_ERROR" = "None" ] \
  || { echo "ERROR: the renderer failed its warm-up ($RENDER_ERROR): $(cat /tmp/barcelona-render-response.json)"; exit 1; }

echo "==> 7/7 Refresh the listings document (TypeScript refresh, about 2 min)"
# Read timeout above RefreshFunction's 300 s Timeout, and one attempt: a
# re-sent invoke would start a second refresh.
REFRESH_ERROR=$(AWS_MAX_ATTEMPTS=1 aws lambda invoke \
  --cli-read-timeout 330 \
  --function-name "$(stack_resource RefreshFunction)" \
  --payload '{"source":"deploy"}' \
  --cli-binary-format raw-in-base64-out \
  --query FunctionError --output text \
  /tmp/barcelona-refresh-response.json)
echo "    $(cat /tmp/barcelona-refresh-response.json)"
[ "$REFRESH_ERROR" = "None" ] \
  || { echo "ERROR: the refresh failed ($REFRESH_ERROR); the previous document stays published"; exit 1; }

echo ""
echo "Done. App URL: $(stack_output AppUrl)"
