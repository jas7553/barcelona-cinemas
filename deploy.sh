#!/usr/bin/env bash
# Full deployment: build assets → package Lambdas → upload assets → deploy stack → refresh listings
#
# First deploy:   ./deploy.sh --guided
# Subsequent:     ./deploy.sh
#
# The TMDb API key is expected to be available from AWS Systems Manager
# Parameter Store, so it does not need to be passed directly at deploy time.
#
# No CloudFront invalidation: pages are never cached at the edge, and asset
# names change with their content.
set -euo pipefail

STACK=$(python3 -c "import tomllib; d=tomllib.load(open('samconfig.toml','rb')); print(d['default']['deploy']['parameters']['stack_name'])" 2>/dev/null \
  || { echo "ERROR: could not read stack_name from samconfig.toml"; exit 1; })
GUIDED=${1:-""}

stack_output() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text 2>/dev/null || true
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

echo "==> 0/5 Validate SAM template"
sam validate

echo "==> 1/5 Build assets and the error page (npm run build → dist/site/)"
npm run build

[ -f dist/site/errors/5xx.html ] || { echo "ERROR: dist/site/errors/5xx.html not found — build may have failed"; exit 1; }
[ -n "$(ls -A dist/site/assets 2>/dev/null)" ] || { echo "ERROR: dist/site/assets/ is empty — build may have failed"; exit 1; }

echo "==> 2/5 SAM build (package Lambdas)"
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
echo "==> 3/5 Upload assets and the error page"
BUCKET=$(stack_output FrontendBucketName)
if [ -n "$BUCKET" ] && [ "$BUCKET" != "None" ]; then
  upload_static "$BUCKET"
else
  echo "    no stack yet — uploading after the deploy"
fi

echo "==> 4/5 SAM deploy"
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

if [ -z "$BUCKET" ] || [ "$BUCKET" = "None" ]; then
  BUCKET=$(stack_output FrontendBucketName)
  [ -n "$BUCKET" ] && [ "$BUCKET" != "None" ] || { echo "ERROR: FrontendBucketName not found in stack outputs"; exit 1; }
  echo "    uploading assets and the error page"
  upload_static "$BUCKET"
fi

echo "==> 5/5 Refresh the listings document (TypeScript refresh, about 2 min)"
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

# A bundle that can't load fails here rather than on the first visit.
echo "    warming the renderer..."
RENDER_ERROR=$(aws lambda invoke \
  --function-name "$(stack_resource RenderFunction)" \
  --payload '{"source":"warm"}' \
  --cli-binary-format raw-in-base64-out \
  --query FunctionError --output text \
  /tmp/barcelona-render-response.json)
[ "$RENDER_ERROR" = "None" ] \
  || { echo "ERROR: the renderer failed its warm-up ($RENDER_ERROR): $(cat /tmp/barcelona-render-response.json)"; exit 1; }

echo ""
echo "Done. App URL: $(stack_output AppUrl)"
