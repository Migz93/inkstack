# Contributing

## Workflow

Start a working branch from up-to-date `develop` and target `develop` for
changes. Inspect the branch and working tree before starting and preserve
other work. Keep commits focused and describe what changed and how it was
tested. See [AGENTS.md](AGENTS.md) for the checkout and review rules.

## Local Development

Install Docker, Python 3 and the Dev Container CLI on the development host.
Run the launcher from the repository root. It installs the locked backend
and UI dependencies and Chromium Headless Shell in the disposable container.

```sh
python3 .devcontainer/manage.py up
python3 .devcontainer/manage.py exec npm run dev
```

In a second terminal, start Vite:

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
`python3 .devcontainer/manage.py down`. This removes the devcontainer and
its two disposable dependency volumes. Follow [Docker cleanup at task closeout](AGENTS.md#docker-cleanup-at-task-closeout) for generated devcontainer images and builder cache. Preserve the retained legacy development home under its owner-release rule.

## Testing and Documentation

Run the required checks in [TESTING.md](TESTING.md). Use the
[documentation index](docs/README.md) to find the guide affected by a change
and update it in the same branch.
