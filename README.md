# Barcelona This Week

A site listing what's showing in Barcelona's cinemas over the coming weeks. It is built for one person on an iPhone, in English first. There are no accounts and no analytics. Films the visitor has seen are kept on the device only.

The spec is [`docs/brief.md`](docs/brief.md); the plan and its decisions are [`docs/plan.md`](docs/plan.md). Domain terms are in [`CONTEXT.md`](CONTEXT.md).

## How it works

1. **Refresh.** A scheduled Lambda (`app/pipeline/`) runs four times a day. It reads the cinema sources, matches films on TMDb, and writes one document, `v2/listings.json`, to S3. A failed run leaves the previous document in place.
2. **Document.** The document is the only contract between the two halves. Its schema is in `app/shared/listings.ts`.
3. **Renderer.** A Lambda behind CloudFront (`app/render/`) reads the document and renders each page per request, as HTML with no hydration. Pages are not cached at the edge. Hashed assets are served from S3.
4. **Browser.** About 2 KB of script (`app/client/`) handles the filters and the seen toggle. Every page works without it.

## Layout of `app/`

| Directory | Holds |
| --- | --- |
| `shared/` | Zod schemas for the document, chains, Madrid time helpers |
| `domain/` | Pure rules: sections, filters, showtimes, the Cinemas map |
| `pipeline/` | Providers, TMDb matching, reconcile, document builder, Refresh Lambda, evals |
| `render/` | Router, pages, styles, fonts, build, Render Lambda |
| `client/` | The browser script |
| `fixture/` | Generates a sample document |
| `e2e/` | Playwright tests, screenshots and size budgets |
| `lint/` | Custom lint rules for the guardrails in plan section 7 |

`cinemas.json` at the root is the registry of cinemas.

## Local setup

Node 24 (see `.nvmrc`), then:

```sh
npm ci
npm run serve
```

`npm run serve` builds the assets and serves the site on port 3000 (`E2E_PORT` or `PORT` change it). Flags go after `--`:

- `--doc <listings.json>` serves a given document. The default is the fixture at the current time.
- `--state default|all-stale` picks a fixture state. Not with `--doc`.
- `--now <ISO-8601>|late-night` stops the clock.

Other commands:

- `npm run fixture -- <out.json> [--now <ISO-8601>|late-night] [--state all-stale]` writes the fixture document.
- `npm run refresh:local -- [--replay <recording-dir>] [--model] [--out <file>] [--state-out <file>]` runs the pipeline from a cold start and stores nothing. It reads `LISTINGS_FEED_URL`, `SECONDARY_LISTINGS_URL` and `TMDB_API_KEY` from the environment or from `.env`. With one unset, that source reports "not configured", or TMDb is skipped. The English feed's pages are read by the model's replies a recording saved (`replies.json`), or with `--model` by Bedrock, which needs AWS credentials that can call it and costs about $0.05 a full read; with neither, it reports "not configured". A replay needs `TMDB_API_KEY` set to any value to replay TMDb. Serve its output with `npm run serve -- --doc <file>`.
- `npm run record -- [--model] [<out-dir>]` records the live sources' HTTP for replay in tests. It reads the same variables. With `--model` it also reads the English feed's pages on Bedrock, as above, and saves the model's replies in `replies.json`, so the recording replays without Bedrock; without it, the English feed isn't recorded.
- `npm run corpus:unpack -- <bundle.json.gz> <out-dir>` turns a refresh's archive bundle (`runs/<date>/<HHMM>-<run id>.json.gz` in the stack's `ArchiveBucketName` bucket) into a recording directory, with the model's readings in `run.json`. It holds no TMDb requests.
- `npm run ranking -- <doc>` prints Home's relevance ranking for a document.

## Checks

- `npm run check`: tsc per layer, ESLint, Stylelint, dependency-cruiser, knip, Prettier.
- `npm test`: unit, property and guardrail tests.
- `npm run evals`: the TMDb matching, event and version-label evals, with output.
- `npm run evals:tmdb`: the TMDb eval from the command line.
- `npm run evals:llm-parse -- parse`: scores the model page reader on the recordings (`full-*` in `app/pipeline/fixtures/recorded/`, untracked: copy them into a worktree, or pass `--recording` a directory, a run archive bundle or `s3://…`) against the films saved for each in `app/pipeline/evals/llm-parse/expected/`. Calls Bedrock, so it needs credentials that can; replies are cached in `.cache/llm-parse/`, and `--offline` uses only those. `pair --recording <earlier> --recording <later>` scores a later refresh's reading of the second; `measure` estimates input tokens. Options are in `app/pipeline/evals/llm-parse/cli.ts`.
- `npm run e2e`: Playwright on every page and state: html-validate, axe, assertions, layout.
- `npm run budgets`: gzip size budgets.
- `npm run shots`: screenshots at five widths, written to `shots/`.

Layout and font checks only count on Linux. CI runs them in the Playwright container; `npm run e2e:linux -- cls.spec.ts` runs the same image locally (needs Docker; Linux `node_modules` stay in a Docker volume).

The pre-commit hooks run `npm run check` and cfn-lint from `.venv`: `python3 -m venv .venv && .venv/bin/pip install pre-commit cfn-lint==1.56.1 && .venv/bin/pre-commit install`.

## Deployment

Merging to `main` deploys: after CI's checks pass, the `deploy` job runs `.github/workflows/deploy.yml`, which runs `./deploy.sh` and then smoke-checks the live pages. "Run workflow" on the Deploy workflow redeploys `main` by hand; the `production` environment refuses other branches and tags. Deploys queue; one never cancels another.

One-time GitHub setup: an environment named `production`, limited to the `main` branch, with the variable `AWS_DEPLOY_ROLE_ARN` (the role from `infra/deploy-role.yaml`).

`./deploy.sh` still runs locally: for a first deploy (the stack doesn't need to exist), to roll back to the `pre-redesign` tag, which has no workflow, and for the next deploy after either. The deploy role can only change app roles that carry its permissions boundary, and a local run is what puts the boundary on roles created without it. It needs AWS credentials, SAM, Node after `npm ci`, and Python 3.11 or later (it reads `samconfig.toml`). A first deploy also needs `NOTIFICATION_EMAIL`, the alert address; later deploys keep the stack's value unless it is set. `samconfig.toml` is committed and holds no secrets; the sources' secrets and the TMDb key are in SSM Parameter Store under `/barcelona-movie-db/`. The script:

- validates `template.yaml`, builds the assets and the error page, and packages both Lambdas;
- uploads the hashed assets and error page to the site bucket, never deleting old assets;
- seeds `v2/listings.json` with a local refresh if the cache bucket has none;
- deploys the stack with `sam deploy`;
- warms the renderer, then invokes a refresh and prints the app URL.

There is no CloudFront invalidation: pages are never cached at the edge, and asset names change with their content.

### Deploy role for GitHub Actions

`infra/deploy-role.yaml` is a separate stack: the IAM role a GitHub Actions job assumes through the account's GitHub OIDC provider to run `./deploy.sh`. Only jobs in this repository's `production` environment can assume it, and its permissions cover the app stack and its resources. The owner deploys it once, and again whenever it changes:

```sh
aws cloudformation deploy --region eu-central-1 \
  --template-file infra/deploy-role.yaml \
  --stack-name barcelona-movie-db-deploy-role \
  --capabilities CAPABILITY_NAMED_IAM
```

The role is named after the stack. Put its `DeployRoleArn` output in a variable named `AWS_DEPLOY_ROLE_ARN` in the repository's `production` environment.

Deploy this stack before the app stack: `template.yaml` refers to the permissions boundary it creates. When the app needs a new permission, add it to the boundary too and redeploy this stack first.
