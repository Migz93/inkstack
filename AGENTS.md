# Inkstack Development

| If you're about to… | Read |
|---|---|
| Start the devcontainer or work on a branch | [CONTRIBUTING.md](CONTRIBUTING.md) and ignored `LOCAL.md` |
| Run checks or validate a Docker image or board | [TESTING.md](TESTING.md) |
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
