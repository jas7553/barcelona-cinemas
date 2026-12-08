#!/usr/bin/env bash
# Runs the e2e suite in CI's Playwright container, the Linux that layout and
# font checks count on. Arguments go to Playwright: `npm run e2e:linux -- cls.spec.ts`.
# Linux node_modules live in a Docker volume so the macOS ones stay untouched.
set -euo pipefail

image=$(sed -n 's/^ *image: \(mcr\.microsoft\.com\/playwright:.*\)$/\1/p' .github/workflows/ci.yml)
tty=$([ -t 1 ] && echo -t || true)

exec docker run --rm $tty --ipc=host \
  -v "$PWD":/work -w /work \
  -v bcn-e2e-node-modules:/work/node_modules \
  -v bcn-e2e-npm-cache:/root/.npm \
  "$image" bash -c '
    set -e
    lock=$(sha1sum package-lock.json | cut -d" " -f1)
    if [ "$(cat node_modules/.lock-sha 2>/dev/null)" != "$lock" ]; then
      npm ci --no-audit --no-fund
      echo "$lock" > node_modules/.lock-sha
    fi
    npm run e2e -- "$@"
  ' -- "$@"
