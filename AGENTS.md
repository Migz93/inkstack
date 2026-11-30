# Inkstack Development

| If you're about to… | Read |
|---|---|
| Start the devcontainer or work on a branch | [CONTRIBUTING.md](CONTRIBUTING.md) and ignored `LOCAL.md` |
| Run checks or validate a Docker image or board | [TESTING.md](TESTING.md) |
| Close out Docker resources | [Docker cleanup at task closeout](#docker-cleanup-at-task-closeout) |
| Change Docker, ports, storage or configuration | [Deployment](docs/deployment.md) |
| Change rendering, persistence or device integration | [Architecture](docs/architecture.md) |

The [documentation index](docs/README.md) lists the remaining guides. Follow
applicable parent instructions and keep host-specific setup in ignored
`LOCAL.md` and task evidence in private storage.

Use the disposable development container as `node` for source edits,
installs and checks. Use the host for Git, reviews and Docker image and
container management. Work on a task branch from current `develop` and use
`origin/develop` as the review base. Follow the maintainer's instructions
for publication and review gates.

Use separate data for development and smoke checks. Preserve the legacy
application and its runtime data. Use synthetic configuration and credentials
in fixtures. Keep host notes, database files and device credentials outside
Git. Confirm with the maintainer before flashing physical hardware or
changing the legacy service.

## Docker cleanup at task closeout

Apply this checklist after successful validation, failed checks and cancellation.
Follow the project's teardown timing, active-job checks and deployment gates.

1. Record exact container names and IDs, image tags and IDs, volume names and any isolated builder name in the private task record as resources are created. Keep host setup in the local runbook.
2. Before removal, confirm task ownership, inspect mounts and check references from running and stopped containers, builds and concurrent work. A name prefix alone does not establish ownership. Defer cleanup if ownership or use is unclear.
3. Stop and remove task-owned disposable containers, then remove unused task-owned disposable volumes and superseded candidate, test and generated devcontainer images. Remove images by exact recorded tag or ID without forcing removal. Preserve resources needed for pending work and keep live images, persistent data and explicitly retained volumes.
4. After live replacement and its recovery path are verified, retain the private recovery record and remove superseded task-owned image references that are unused and no longer needed. Defer removal and get the owner's direction if the superseded image is the only usable fallback. Create a recovery tag only when the owner requests image retention. Keep any explicitly retained recovery images until the owner releases them.
5. Run `docker buildx du --builder <name>` to check cache usage and reclaimable space for the selected builder. Reclaim isolated task cache only after confirming the builder is task-owned and idle. Manage shared cache separately under a builder-scoped maintenance policy with age or size limits and an active-build check. Keep host-wide pruning out of task closeout.
6. Verify removals and record retained or deferred resources and the reason in the private task handoff.
