# Contributing

Thanks for taking an interest in Inkstack.

## Workflow

Start a focused task branch from current `develop` and target `develop` for
changes. Keep `main` for stable releases and tag versions from their release
merge commits. Inspect the branch and working tree first and preserve other work.
See [AGENTS.md](AGENTS.md) for the checkout and review rules and
[Workflow Reference](docs/workflow.md) for publishing and PR conventions.

## Pull Requests

Please keep pull requests focused and practical.

- Use semantic titles such as `feat:`, `fix:`, `docs:`, `chore:`, `refactor:` or `ci:`
- Explain what changed and why
- Mention what a reviewer should verify
- Open as a draft after independent review and maintainer approval. Squash
  ordinary PRs into `develop` and use a merge commit for release PRs into `main`.
- Call out release, Docker, auth, schema or hardware impact when relevant

## Local Development

Install Docker, Python 3 and the Dev Container CLI on the development host.
Run the launcher from the repository root. It installs the locked backend
and UI dependencies and Chromium Headless Shell in the disposable container.

```sh
python3 .devcontainer/manage.py up
python3 .devcontainer/manage.py exec npm run dev
```

In a second terminal, start Vite.

```sh
python3 .devcontainer/manage.py exec npm --prefix ui run dev -- --host 0.0.0.0
```

Open `http://localhost:9341`. Vite proxies API, auth, image and health
requests to the backend. Host ports 9341 (UI) and 9340 (backend) bind
to loopback. Use separate storage and synthetic data for local development.

Run application commands as `node` in the container. Run Git, reviews and
Docker image and container management on the host. See ignored `LOCAL.md`
for the host launcher and setup.

Stop preview processes and check for concurrent use before running
`python3 .devcontainer/manage.py down`. This removes the devcontainer and its
two disposable dependency volumes. Follow [Docker cleanup at task closeout](AGENTS.md#docker-cleanup-at-task-closeout)
for generated images and builder cache. Preserve the retained legacy
development home under its owner-release rule.

## Testing

See [TESTING.md](TESTING.md) for the required checks, test coverage,
disposable Docker validation and physical board procedures.

## Technical Docs

See [docs/README.md](docs/README.md) for the technical reference.
When architecture, persistence, generation or integration behaviour changes,
update the relevant guide in the same branch or PR. Link new guides from the
index.

## Coding Notes

- Keep changes scoped to the task.
- Keep local files, credentials and temporary build output out of Git.
- Update documentation when behaviour or setup changes.
- Call out changes to firmware, runtime images, authentication or setup in the PR.

## Reporting Bugs And Requesting Features

Open a clear issue with the affected build, reproduction steps, expected
behaviour and relevant sanitized logs or screenshots. For board problems,
include the board and panel model and the stage at which setup or refresh
failed. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

## Updating Bundled Firmware

The Docker image packages the precompiled Seeed EE04 and dual-display FireBeetle
firmware from [`firmware/bundled/`](firmware/bundled/). The in-app **Flash**
wizard serves those board-specific files. Update the firmware packages when
changing the firmware sources.

Use a disposable build environment with Arduino CLI 1.2.2 and Node.js. Start
with an empty Arduino data directory.

```sh
arduino_workspace="$(mktemp -d)"
export ARDUINO_DIRECTORIES_DATA="$arduino_workspace/data"
export ARDUINO_DIRECTORIES_DOWNLOADS="$arduino_workspace/downloads"
export ARDUINO_DIRECTORIES_USER="$arduino_workspace/user"
export ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp32:esp32@3.3.11
arduino-cli lib install ArduinoJson@7.4.2
sh firmware/update-bundled.sh
```

Commit the refreshed flash files and licences with the firmware source changes.
Run the [Docker smoke test](TESTING.md#docker-smoke-test) and arrange the
relevant physical board check for firmware or provisioning changes.
