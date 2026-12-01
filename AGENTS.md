# Agent Guidelines

Read applicable ancestor instructions and ignored `LOCAL.md` before starting
work. Keep host setup in the local runbook and task evidence in private
storage.

## Project Facts

| | |
|---|---|
| App name | `inkstack` |
| Port | `9305` |
| Container data directory | `/config` |
| Workspace path | `/workspaces/inkstack` |
| Integration branch and review base | `develop` and `origin/develop` |
| Checks and test suite | [TESTING.md](TESTING.md) |
| Integrations to flag in review | Board provisioning, firmware, external sources and image publishing |

## Before You Start — What To Read

| If you're about to… | Read |
|---|---|
| Start the devcontainer or work on a branch | [CONTRIBUTING.md](CONTRIBUTING.md) and ignored `LOCAL.md` |
| Prepare a PR, review, release or security triage | [Workflow Reference](docs/workflow.md) |
| Run checks or validate a Docker image or board | [TESTING.md](TESTING.md) |
| Change Docker, ports, storage or configuration | [Deployment](docs/deployment.md) |
| Change rendering, persistence or device integration | [Architecture](docs/architecture.md) |
| Change cleanup or retention | [Maintenance](docs/maintenance.md) |
| Pick a colour for the admin UI | [Colour Scheme](docs/colour-scheme.md) |

The [documentation index](docs/README.md) lists the remaining guides.

## Where You're Running

Inspect the checkout, mounts and concurrent use before starting the
disposable development container. Edit source, install dependencies and run
checks in the container as `node`. Use the host for Git, reviews and Docker
image and container management.

## Live Container Conventions

Use separate storage and synthetic configuration for development and smoke
checks. Keep credentials and database files outside Git. Preserve the legacy
application and its runtime data. Confirm with the maintainer before flashing
physical hardware or changing the legacy service.

## Rebuilding The Container After Code Changes

Use the [manual smoke test](TESTING.md#manual-smoke-test) to validate a
runtime image with fresh storage. Follow the maintainer's authorization and
[deployment procedure](docs/deployment.md#live-replacement-and-verification)
for live replacement. Documentation-only changes need documentation checks.

## Docker cleanup at task closeout

Apply this checklist after successful validation, failed checks and cancellation.
Follow the project's teardown timing, active-job checks and deployment gates.

1. Record exact container names and IDs, image tags and IDs, volume names and any isolated builder name in the private task record as resources are created. Keep host setup in the local runbook.
2. Before removal, confirm task ownership, inspect mounts and check references from running and stopped containers, builds and concurrent work. A name prefix alone does not establish ownership. Defer cleanup if ownership or use is unclear.
3. Stop and remove task-owned disposable containers, then remove unused task-owned disposable volumes and superseded candidate, test and generated devcontainer images. Remove images by exact recorded tag or ID without forcing removal. Preserve resources needed for pending work and keep live images, persistent data and explicitly retained volumes.
4. After live replacement and its recovery path are verified, retain the private recovery record and remove superseded task-owned image references that are unused and no longer needed. Defer removal and get the owner's direction if the superseded image is the only usable fallback. Create a recovery tag only when the owner requests image retention. Keep any explicitly retained recovery images until the owner releases them.
5. Run `docker buildx du --builder <name>` to check cache usage and reclaimable space for the selected builder. Reclaim isolated task cache only after confirming the builder is task-owned and idle. Manage shared cache separately under a builder-scoped maintenance policy with age or size limits and an active-build check. Keep host-wide pruning out of task closeout.
6. Verify removals and record retained or deferred resources and the reason in the private task handoff.


## GitHub Workflow

Check the current branch and working tree before edits. Use a task branch
from current `develop` and review against `origin/develop`. Preserve
unrelated changes and branches. Follow the maintainer's instructions
for publication and review gates. See [Workflow Reference](docs/workflow.md)
for the review loop and PR conventions.

Update the relevant technical guide alongside lasting behaviour changes and
link new guides from [docs/README.md](docs/README.md).
