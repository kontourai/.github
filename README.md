# Kontourai GitHub Workflows

This repository hosts the public organization profile, shared community health
files, and organization-level GitHub workflow plumbing.

- [`profile/README.md`](profile/README.md) is the public product map shown on the
  Kontour AI organization page. Keep repository names and product boundaries in
  that file aligned with the owning repositories and
  [kontourai.io](https://kontourai.io).
- [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) supplies default issue
  intake for repositories that do not override it locally.
- [`.github/workflows/`](.github/workflows/) contains reusable workflows called
  by product repositories.

## Lightweight hosted checks

The [docs gate](.github/workflows/docs-gate.yml) and [version drift report](.github/workflows/version-set-drift.yml)
use `ubuntu-latest` by default. A caller can add `slim: true` under the job's
`with` to run the same check on `ubuntu-slim`. Pin the reviewed workflow commit.

```yaml
jobs:
  gate:
    uses: kontourai/.github/.github/workflows/docs-gate.yml@<full-commit-sha>
    with:
      slim: true
```

For a quick rollback set the **calling repository's** Actions variable
`KONTOUR_CI_STANDARD` to `true` and start a fresh run. Delete the variable
to restore the choices in the workflows. Neither input accepts a runner label.
Check the job setup log for the selected image. Queued work keeps its original
selection. Test both images when a dependency changes.

Use this option for short checks that fit [GitHub's slim image](https://github.com/actions/runner-images/blob/main/images/ubuntu-slim/ubuntu-slim-Readme.md)
and its 15-minute limit. The two checks retain their ten-minute timeout.
Keep service containers, privileged operations and browser builds on suitable
runners. Public repositories already get standard GitHub-hosted runners
[without compute charges](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

## Self-hosted build fleet

Kontour CI jobs select capabilities, not a physical host. Use the smallest label
set that describes the work:

```yaml
jobs:
  linux-container-tests:
    runs-on: [self-hosted, Linux, X64, kontour-linux, docker]
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10 # v6.0.3
        with:
          persist-credentials: false
      # Replace the placeholder with a reviewed full commit SHA.
      - uses: kontourai/.github/actions/runner-preflight@<full-commit-sha>
        with:
          require-docker: "true"
      - run: npm test

  windows-native-tests:
    runs-on: [self-hosted, Windows, X64, kontour-windows, native]
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10 # v6.0.3
        with:
          persist-credentials: false
      # Replace the placeholder with a reviewed full commit SHA.
      - uses: kontourai/.github/actions/runner-preflight@<full-commit-sha>
      - shell: pwsh
        run: npm test
```

`kontour-linux` and `kontour-windows` are the stable fleet contracts. Add a
capability label such as `docker` or `native` only when the job needs it. Do not
use the `desktop-win` diagnostic label in normal workflows: keeping the host
out of the contract lets another machine satisfy the same job without a CI
edit. Add an `android` label only after the complete Android toolchain has been
installed and smoke-tested on that runner.

The lightweight `runner-preflight` composite action fails early when a runner
does not provide the capability its labels promise. The reusable
[`self-hosted-runner-smoke.yml`](.github/workflows/self-hosted-runner-smoke.yml)
workflow tests the shared fleet itself and can be called from another workflow:

```yaml
jobs:
  build-fleet:
    # Replace the placeholder with a reviewed full commit SHA.
    uses: kontourai/.github/.github/workflows/self-hosted-runner-smoke.yml@<full-commit-sha>
```

Always use an immutable full commit SHA for shared actions and workflows that
run on persistent infrastructure. Dependabot or a deliberate fleet-contract PR
should advance that pin; do not let a moving branch silently change executable
CI in every consumer.

Private does not automatically mean trusted. Persistent runners must execute
only protected refs, reviewed manual dispatches, or branches whose authors are
trusted with host-level code execution. Do not route untrusted forks or other
untrusted `pull_request` code to them, including through `pull_request_target`.
Use GitHub-hosted or one-job ephemeral runners for untrusted changes. Restrict
the organization runner group to explicitly enrolled repositories (and selected
workflows where the provider supports it), grant minimal permissions, and set
`persist-credentials: false` on checkouts that do not push.

Keep job output bounded, set a timeout on every self-hosted job, use workflow
`concurrency` to cancel superseded branch runs, and leave repository-specific
dependency caches to the owning workflow. Each runner accepts one job at a
time; horizontal capacity comes from registering more runners with the same
capability labels.

For a Windows host whose WSL distribution needs an SSD-backed runner workspace,
use the generic [Windows + WSL runner workspace kit](runner-host/README.md).
It attaches a parameterized VHD at boot and mounts it by ext4 UUID before
runner services start; it does not modify a live host from this repository.

### Shared physical-host capacity

Windows-native and WSL/Linux runners can still compete for CPU, RAM, disk, or a
single GPU when they are registered on the same physical Windows host. Use the
`physical-host-capacity` action for that shared-host subset. It acquires a
weighted lease rather than serializing every job, and its JavaScript action
post-step releases the lease after normal failure or workflow cancellation.

The `coordination-root` values below are different OS paths to the **same
NTFS-backed directory**. `host-id` is a stable literal identity for that one
physical host, not the Windows or WSL runner name. Give only trusted runner
identities write access to that directory; a writer can reserve or remove
capacity for every participant.

```yaml
jobs:
  windows-native-build:
    runs-on: [self-hosted, Windows, X64, kontour-windows, native]
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10 # v6.0.3
        with:
          persist-credentials: false
      - uses: kontourai/.github/actions/physical-host-capacity@<full-commit-sha>
        with:
          coordination-root: 'D:\kontour-runner-capacity'
          host-id: desktop-win-01
          capacity-units: '8'
          lease-weight: '5'
          timeout-seconds: '240'
          owner-lifetime-seconds: '7800' # shared 125-minute maximum plus 5-minute recovery margin
      - shell: pwsh
        run: npm test

  wsl-linux-tests:
    runs-on: [self-hosted, Linux, X64, kontour-linux, docker]
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10 # v6.0.3
        with:
          persist-credentials: false
      - uses: kontourai/.github/actions/physical-host-capacity@<full-commit-sha>
        with:
          coordination-root: /mnt/d/kontour-runner-capacity
          host-id: desktop-win-01
          capacity-units: '8'
          lease-weight: '3'
          timeout-seconds: '240'
          owner-lifetime-seconds: '7800' # shared 125-minute maximum plus 5-minute recovery margin
      - run: npm test
```

Inputs are parsed as strict integers (`timeout-seconds` may be `0` for an
immediate fail). The root must be an existing absolute path and must be
provisioned before any workflow can use it; the action never creates a root,
marker, manifest, or queue directories. Provision once from a trusted host
administrator account, using either the Windows root or its WSL mount:

```sh
node scripts/provision-physical-host-capacity.mjs \
  --root /mnt/d/kontour-runner-capacity \
  --host-id desktop-win-01 \
  --capacity-units 8 \
  --owner-lifetime-seconds 7800
```

Provisioning writes an externally located `.kontour-physical-host-id` marker
and a schema-versioned `host-manifest.json`. Its host ID, capacity,
owner lifetime, and `bounded-owner-deadline-v1` strategy are authoritative:
every participant must match them exactly before acquire or release
can proceed. Do not delete or edit this manifest in place. For the supported
Station-wide schema-v7 6000-to-7800-second migration, first drain every runner
and recover any remaining owner records, then create the fixed quiescence
marker and run the explicit migration:

```sh
printf 'desktop-win-01\n' > /mnt/d/kontour-runner-capacity/.kontour-physical-host-quiesced
node scripts/migrate-physical-host-owner-lifetime.mjs \
  --root /mnt/d/kontour-runner-capacity \
  --host-id desktop-win-01 \
  --capacity-units 8 \
  --old-owner-lifetime-seconds 6000 \
  --new-owner-lifetime-seconds 7800
```

The command accepts only that exact schema-v7 host contract, requires the
regular marker to contain exactly the host ID, and refuses leases, tickets,
control ownership, staging residue, malformed queue-sequence state, symlinks,
or unexpected entries. It atomically publishes the new manifest and retains
the exact old one as
`host-manifest.owner-lifetime-6000-to-7800.backup.json`; it consumes the
quiescence marker on success. Re-running with a newly created marker validates
an already-exact 7800-second manifest without changing it. For any other host
contract change, drain the root and deliberately re-provision every caller.

The action never starts a detached process. Its post step releases the lease on
normal failure or cancellation. If GitHub removes a command file after the
lease is acquired, the main step releases its own lease immediately; the post
step remains an idempotent fallback. Both lease and FIFO ticket records include
repository, run/attempt, workflow, job, and runner metadata to make contention
diagnostics actionable while a job is still waiting. The coordinator owns each
record's token, weight, sequence (tickets), and timestamps; caller metadata
cannot replace those fields.
If the runner is lost before either cleanup path can run, a later participant
reclaims its lease or queue ticket only after the recorded owner lifetime
expires. Set `owner-lifetime-seconds` to at least the workflow job's
`timeout-minutes` in seconds plus a conservative recovery margin; all callers
for a root must use the same value.

This is the action's liveness boundary without a GitHub token or API: expiry
does not probe GitHub or prove a process died. It is safe only because the
workflow contract guarantees the owner cannot still run beyond its declared job
timeout. Do not set a lifetime below that timeout. The shared default is 7800
seconds: Station's 125-minute maximum job timeout plus five minutes of recovery
margin.

Roots provisioned by schema v6 are read in compatibility mode so the first
updated participant can clear the stranded records from a killed runner. Those
legacy records have no deadline, so their shared-file timestamp uses at least
the 7800-second shared safety floor even if a caller supplies a shorter value.
Drain and re-provision the root afterward to make the v7 deadline contract
authoritative. Do not change a v7 root's shared lifetime while live records
exist: drain it first, then re-provision every caller with the same value.

Waiting jobs create durable weighted FIFO tickets. Their order comes from a
shared monotonic sequence assigned under the control protocol—not process
clock time—so Windows/WSL wall-clock skew cannot reorder waiters. Only the
oldest ticket may claim available capacity, so later small jobs cannot starve
an older larger job. The action deliberately does not backfill a smaller ticket
around an oversized head: without a separate bounded-bypass and aging policy,
that optimization can starve the head indefinitely. Timeout cleanup retries independently for up to five
seconds even when the acquisition timeout is zero.
Contention diagnostics are capped and include an omitted-entry count. Each
shown lease or ticket identifies its repository, run/attempt, workflow, job,
and runner; individual metadata values are length-bounded. Older records that
predate this metadata remain valid and are reported as `unknown`, rather than
being treated as corrupt. Use the ticket UUID in the diagnostic with the
recovery command only after the documented quiescence check.

Sequence values are append-only directory markers, so a crash can leave a gap
but cannot truncate or reorder an assigned value. Lease and ticket JSON is
written and fsynced in the private `staging/` directory before an atomic rename
publishes the final record.

Control ownership uses a fully-synced candidate JSON file with an immutable
owner token, instance token, and bounded repository/run/workflow/job/runner
metadata. It atomically hard-links that file to `control-tickets/active`, so
Windows and WSL observe one immutable active record with no empty-lock window.
Native NTFS can transiently deny a just-published `active` read while another
handle is closing; those reads retry only within the existing control deadline
and must eventually validate a complete owner record or fail closed.
The same deadline applies when NTFS denies publication itself and no active
owner record appears, preventing an unbounded contention loop.
The normal post step may reclaim an active lock only when its persisted owner
token exactly matches that same job's token—for example, when GitHub cancelled
its `acquire` process while it held control. Cleanup first hard-links the exact
active instance to a deterministic private retirement claim; only the cleaner
that created that claim may unlink `active`. A second same-owner cleanup never
deletes a later foreign active record. The live candidate remains an inode
witness until protected work exits: immediately before entering that work,
`active` must still name the exact owner/instance and inode, never merely the
same owner token.

Candidate and retired artifacts are cleaned only when their filename and
owner token exactly match the post step. A retirement claim whose active link
still exists is intentionally fail-closed: it means a cleaner may have died
between claiming and unlinking, so it requires the documented quiesced manual
recovery rather than automatic stealing. If `active` is already absent, a
later invocation with that exact owner token consumes only its deterministic
detached candidate and retirement paths before it publishes a new lock; it
never scans or removes other owners' artifacts. Different owners never steal
automatically, and incomplete, malformed, or redirected active records fail
closed. After draining the runners and confirming no owner job is live, an
operator must create the distinct regular
`.kontour-physical-host-quiesced` file (never the permanent identity marker)
containing exactly the host ID after draining the runners, then run the
explicit recovery command for one record:

```sh
printf 'desktop-win-01\n' > /mnt/d/kontour-runner-capacity/.kontour-physical-host-quiesced
node scripts/recover-physical-host-capacity.mjs \
  --root /mnt/d/kontour-runner-capacity \
  --host-id desktop-win-01 \
  --capacity-units 8 \
  --owner-lifetime-seconds 7800 \
  --recover lease:<owner-uuid>
```

Use `--recover ticket:<owner-uuid>` for a confirmed-abandoned queue ticket,
`--recover sequence:<20-digit-marker>` only for a malformed regular sequence
entry, or `--recover control:active` for a wedged control record. The command never
accepts a broad clear operation. Never delete the external marker, manifest,
queue-sequence directory, staging directory, or an unreviewed record. On success it removes the
quiescence marker; on failure, inspect it before removing it when the root is
safe to resume.

When the record contains complete GitHub owner metadata and that exact run
attempt is already terminal, a manually dispatched workflow in the **owning
repository** may invoke `actions/recover-terminal-capacity-owner` instead of
draining both sides of the host. Grant that workflow only `actions: read` and
`contents: read`, pass its `${{ github.token }}`, and pin this action to a
reviewed immutable commit. The action requires `owner-repository` to equal the
invoking repository so the token can authoritatively read the private owner's
run. It also requires the operator to repeat the exact run ID, attempt, and
record UUID, then queries GitHub's exact-attempt API. A live, queued,
mismatched, unreadable, or unavailable owner proof preserves the record. A
successful proof revalidates the record's SHA-256 under the existing control
transaction before deleting only that lease or ticket. It does not recover
control locks, sequence markers, records without GitHub metadata, or records
owned by another CI provider; those continue to require the quiesced recovery
path above.

## Issue intake to Project v2

Every kontourai repository with issues enabled should install a thin caller workflow at `.github/workflows/add-to-project.yml`. On `issues.opened`, `issues.reopened`, and `issues.closed`, the caller invokes the reusable workflow in this repository:

```yaml
name: Add issue to org project

on:
  issues:
    types: [opened, reopened, closed]

permissions:
  contents: read
  issues: read

jobs:
  add-to-project:
    uses: kontourai/.github/.github/workflows/add-issue-to-project.yml@main
    secrets:
      ADD_TO_PROJECT_PAT: ${{ secrets.ADD_TO_PROJECT_PAT }}
```

The reusable workflow adds the issue to [Flow Agents Builder Platform](https://github.com/orgs/kontourai/projects/1), resolves the target Status option ID by name at runtime, and sets the Project v2 `Status` field: `Triage` on `opened`/`reopened`, `Done` on `closed`.

### Required owner setup

Create an organization secret named `ADD_TO_PROJECT_PAT` before enabling the caller workflows:

1. Create a classic PAT with the `project` scope, or use a GitHub App installation token that can write organization Project v2 items.
2. Open `https://github.com/organizations/kontourai/settings/secrets/actions`.
3. Create an organization repository secret named `ADD_TO_PROJECT_PAT`.
4. Grant the secret repository access to all organization repositories (or at minimum every repo with issues enabled — the rollout script discovers that set dynamically).

The default `GITHUB_TOKEN` cannot write organization-level Project v2 items, so the workflow is expected to fail until this secret exists and has project write permission.

### Close-to-Done

Issue close → `Done` is handled by the same reusable workflow (the caller's `closed` trigger), so the whole intake lifecycle lives in versioned, reviewable code. Optionally also enable the built-in Project workflow ("item closed → set Status: Done") at `https://github.com/orgs/kontourai/projects/1/workflows` as redundancy — the two are idempotent together.

### Rollout

`scripts/open-add-to-project-rollout-prs.sh` opens the thin-caller PRs for the remaining consumer repositories after the central workflow and `flow-agents` pilot have merged. Do not run it before the pilot proves the secret and reusable workflow path.

## Veritas advisory governance

Repositories using observe-only Veritas readiness should call the shared workflow instead of copying its setup and execution steps:

```yaml
jobs:
  readiness:
    uses: kontourai/.github/.github/workflows/veritas-advisory.yml@main
```

Set `with: { install-browser: true }` only when the repository's evidence check needs Chromium. `runner-image` defaults to `ubuntu-latest`; callers with pinned browser tools can select a compatible image, for example `with: { install-browser: true, runner-image: ubuntu-24.04 }`. A runner-image choice does not change the evidence commands or verdict policy. The shared job pins published Veritas 1.12.5 and checks out the exact requested head. Its 30-minute outer timeout remains defense in depth; evidence-check limits and protected scope remain owned by the repository Repo Map.

The summary shows the actual PASS, FAIL or ERROR verdict, enforcement mode, attestation state including expiry, and counts of returned and required checks with passing results. An advisory FAIL emits a workflow warning. Missing evidence stays visible even if a job completes. Check the artifact for individual results and policy warnings. The artifact retains the canonical report, a source-bound execution JSON with every returned check stdout/stderr, and a readable transcript. Capture files use private modes without changing the test child's normal umask. An advisory job success means reporting completed, and may include a readiness FAIL. Installation/import errors always fail the job.

Use `with: { require-ready: true }` when the caller needs the actual readiness verdict to determine the job result. This opt-in does not change other callers or branch protection rules. A source commit change or tracked source mutation during execution refuses a PASS.

## Version set and drift check

[`version-set.json`](version-set.json) is the org's tested set of `@kontourai/*`
versions, the compatibility train. Its `packages` keys are the explicit, reviewed list
of packages on the train; each version is that package's npm `latest` on the train
date. `previous` keeps the train before it, and `consumers` lists the public
repositories the org-wide report checks. The set moves only by pull request:

```bash
node scripts/version-set-refresh.mjs --train 2026.11-a [--add @kontourai/<name>]
```

The refresh reads npm `latest` for every listed package, refuses a prerelease or a
version older than the current set, moves the current train to `previous`, and writes
the file for review. A reviewer who wants to hold a package back edits its version
before merging.

A repository reports its drift by calling the reusable workflow:

```yaml
jobs:
  version-set-drift:
    uses: kontourai/.github/.github/workflows/version-set-drift.yml@main
```

The workflow runs the drift script and lockfile from the commit of the workflow file
the caller pinned (`job.workflow_sha`). It reads only `version-set.json` from
`version-set-ref` (default `main`), so a caller pinned to a SHA still sees the current
train, and a change to the script on `main` cannot break it. Additive fields in the
set are ignored. A format change bumps `schemaVersion`. A pinned script that meets a newer
`schemaVersion` skips the check with a warning and exits 0, so it never fails the
caller; under `--fail-on` it exits 2, because a gate cannot be evaluated. Re-pin the
workflow to pick up the newer reader.

The job reads only `package.json` files (the root and every non-private workspace from
`workspaces` or `pnpm-workspace.yaml`) and `pnpm-workspace.yaml`. It stays inside the
checkout: it refuses symlinked manifests, paths that resolve outside the checkout or
cannot be resolved, and workspace patterns with `..`. It runs no code from the caller
and holds no credentials. Every line it prints starts with fixed text (`error: `,
`Repository `, and so on). Paths, labels and manifest text are printed with
non-printable characters escaped, and the job summary shows them as code spans. So a
manifest, directory name or label cannot start a workflow command or inject Markdown.
Each `@kontourai/*` spec is classified against the set:

- `current` admits the set's version.
- `behind` misses it but has not fallen a breaking release behind the previous train.
- `stale` admits nothing as new as the previous train's compatibility floor, which is
  its major (`x.0.0`), its minor for 0.x (`0.y.0`), or its patch for 0.0.x (`0.0.z`).
- `ahead` admits only newer versions.
- `unrecognized` is not a semver range.
- `untracked` names a package outside the set.

Specs that point inside the repository (`workspace:`, `file:`, or a package the
repository itself contains) are skipped.

The workflow is advisory: it lists drift in the job summary and succeeds. It fails
only when it cannot read a manifest or the set. The script also has two failing modes,
which no shared workflow uses:

- `--fail-on stale` fails only on `stale` specs. It guarantees two things:
  - A consumer that was current when a train landed is never failed by the next
    train, so advancing the set never fails a consumer that was current.
  - Non-breaking trains never stale an exact pin. A pin goes stale only once a
    breaking release (a major, a 0.x minor, or a 0.0.x patch) has moved past it and a
    further train has elapsed.

  A consumer that was already behind gets no such guarantee: once a breaking release
  is more than one train old, it fails.
- `--fail-on drift` fails on any spec that misses the set's version. Use it to audit
  the whole org: `node scripts/version-set-drift.mjs --all --fail-on drift` clones the
  manifests of every listed consumer and exits 0 only when all of them are on the train.

## Product docs: gate and Pages

Every product publishes gated docs with [`@kontourai/corpus`](https://github.com/kontourai/corpus).
The repository declares its purpose, what it is built on, its published documents and MCP topics in a root
`corpus.json` (`schemaVersion: 2`; Corpus refuses the retired `docs-kit.json`),
then calls two thin workflows:

```yaml
# .github/workflows/docs.yml
on:
  pull_request:
  merge_group:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  gate:
    uses: kontourai/.github/.github/workflows/docs-gate.yml@main
  pages:
    if: github.event_name == 'push' || github.event_name == 'workflow_dispatch'
    needs: gate
    permissions:
      contents: read
      pages: write
      id-token: write
    uses: kontourai/.github/.github/workflows/docs-pages.yml@main
```

`docs-gate.yml` checks the manifest, links and anchors, that every `docs/**/*.md` is
published or excluded, that topics resolve, and on pull requests and merge-queue
entries that a change to a
document's `covers` paths updates that document or adds a new local review
whose input/output byte bindings match the candidate. A no-copy-change review
uses `corpus-content.json`, includes every changed covered source and the
covering document, and records a concrete note and limits. `docs-pages.yml` deploys the site
and `docs-bundle.json` to `https://kontourai.github.io/<repo>/`; set the repository's
Pages source to GitHub Actions. The [hub](https://kontourai.github.io/) and the aggregate
docs MCP read those bundles after deployment. Their source revision identifies
the captured documentation; it does not establish prose or runtime correctness. A repository that gates pull requests through `pull_request_target`
passes `with: { repository: ${{ github.event.pull_request.head.repo.full_name }}, ref: ${{ github.event.pull_request.head.sha }} }`
to `docs-gate.yml`, so the gate checks the change rather than the base branch;
the gate only reads files and holds no credentials or secrets. A product that also hosts non-docs pages (for example a live demo) passes
`with: { extra-build-command: npm run build:demo }` to `docs-pages.yml`; the command
runs after the docs build with dependencies installed and `DOCS_SITE_DIR` set, and may
only add files. Both workflows run Corpus from git at the commit pinned in their
`corpus-ref` default. The current pin is Corpus commit
`b127e35a818b532369843731b3c64792baade83e`, which keeps long inline text within
narrow pages while code blocks and wide tables scroll locally. Updating the
shared default upgrades callers that omit both override inputs on their next
run; callers with an explicit pin need their own reviewed update. A product that declares
a `decisions` block in `corpus.json` also gets the decisions gate (records, index freshness and,
on pull requests, the numbered-ADR freeze) from the same job.

## Require documentation checks for merge

A reusable workflow only runs a check. GitHub must separately require that
check for the default branch. `scripts/documentation-enforcement.mjs` prepares
or adds a dedicated repository ruleset for an observed GitHub Actions context:

```sh
GH_TOKEN="$(gh auth token)" node scripts/documentation-enforcement.mjs \
  --repo example/product --head <full-default-branch-sha> \
  --context 'gate / Docs gate'
```

This command is read-only by default. Inspect its proposed rule, then repeat
with `--apply` to add it. Applying requires verified repository-admin standing,
a successful latest check at the exact default-branch head, and a second head
read before mutation. The new rule applies to the default branch, binds the
observed GitHub Actions integration, and has no bypass actors. It does not
replace branch protection, remove required checks, or alter other rulesets.
An existing rule with different settings is refused for explicit reconciliation.
The script verifies that existing rule IDs remain after creation.

Add meaningful `covers` paths before requiring freshness, keep the shared gate
strict, and run negative controls before promotion. Byte reviews permit a
justified no-prose-change decision; they do not prove the decision true. A
required job with no coverage mappings still cannot establish source review.
Repositories using a separate stronger review ledger can retain that owner.

GitHub plan or permission failures remain `NOT_VERIFIED`. A response lost after
a write also remains unverified; inspect GitHub rather than assuming no change.
Do not change a
private repository's visibility or weaken another protection to work around a
403. Record the blocker and keep the workflow checks active.

## Secret scan

Repositories can call the reusable `secret-scan.yml` workflow to scan complete
git history reachable from the checked-out ref. It intentionally does not scan
other fetched remote branches: those commits are not part of the caller's PR or
branch and must not fail its gate. A secret in the caller's HEAD history,
including a fixture intentionally committed on that PR, remains a failing,
redacted finding.

The checkout depth is not caller-configurable: the workflow always checks out
full history (`fetch-depth: 0`) and fails closed with a non-zero exit unless
`git rev-parse --is-shallow-repository` reports exactly `false`. A shallow
checkout, an empty result, an unexpected value, or the command itself
erroring all fail the run rather than silently scanning a partial history.

During checkout, Git aborts an HTTP transfer that averages less than one
byte per second for 60 seconds. The pinned checkout action can then retry
the fetch up to twice. The checkout step has five minutes within the
20-minute job limit. If retries run out or checkout times out, the job
fails before scanning.

Self-hosted secret scans must provide capacity root and host identity. The
reusable workflow fixes `capacity-owner-lifetime-seconds` at 7800 seconds and
forwards it to the physical-host action, so it remains compatible with the
shared 125-minute Station capacity manifest plus a five-minute recovery margin.

## Terraform stack

`terraform-stack.yml` plans one Terraform stack (a directory with its own
backend) and applies it only on a `push` to `main` whose plan has changes and
whose diff touched `.tf` files or `modules/` under that directory. Callers own
triggers and path filters, pass `working-directory`, and forward secrets with
`secrets: inherit`:

```yaml
jobs:
  terraform:
    # Replace the placeholder with a reviewed full commit SHA.
    uses: kontourai/.github/.github/workflows/terraform-stack.yml@<full-commit-sha>
    with:
      working-directory: stacks/example
      plan-ref: ${{ inputs.plan_ref }}
    secrets: inherit
```

The job runs on the self-hosted fleet with the caller's Cloudflare and HCP
Terraform secrets. A workflow-restricted runner group matches a job by the
workflow file that defines it, which for this job is `terraform-stack.yml`, not
the caller. Allowing `terraform-stack.yml@<sha>` therefore lets any branch of
any caller reach the fleet, including pull-request branches; review that
before adding the entry.

## Release-note policy

Repositories that use normal merge commits use GitHub's supported `PR_TITLE/BLANK` setting pair.
Pull request titles are plain-language, non-conventional summaries; implementation commits remain
the conventional release-note source. The merge therefore preserves the PR boundary without
introducing a second conventional message for release automation to parse.

Audit or apply the policy to an explicit public-repository set:

```bash
node scripts/release-note-policy.mjs check --suite
node scripts/release-note-policy.mjs apply --suite
```

The versioned suite target lists every public Kontour repository currently using Release Please.
The command changes only GitHub's merge title/body settings to the supported `PR_TITLE`/`BLANK`
pair and verifies the resulting state. Contributors must keep PR titles free of Conventional Commit
prefixes such as `fix:` and `feat:`; those prefixes belong on implementation commits.
Repositories with merge commits disabled are already compliant.
