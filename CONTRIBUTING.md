# Contributing

Start the disposable container on a development host with Docker and the Dev
Container CLI installed.

```sh
python3 .devcontainer/manage.py up
python3 .devcontainer/manage.py exec npm run dev
```

In a second terminal, run the Vite development server.

```sh
python3 .devcontainer/manage.py exec npm --prefix ui run dev -- --host 0.0.0.0
```

The backend and frontend dev ports bind to host loopback ports 9340 and 9341.
The development container installs the locked dependencies and a Chromium
headless shell. Its config directory and dependency volumes are disposable.
Run `python3 .devcontainer/manage.py down` after stopping your previews and
checking that nobody else is using the container.

Use the working branch `rebuild` during the initial build. Keep commits scoped
to one purpose. Run the checks in [TESTING.md](TESTING.md) before sharing changes.
