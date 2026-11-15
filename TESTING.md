# Testing

From the development container, run:

```sh
npm run lint
npm run typecheck
npm run typecheck:ui
npm run build
npm run build:ui
npm test
python3 -m unittest discover -s .devcontainer -p test_manage.py
```

The browser test starts an isolated server and uses a local calendar fixture. It checks admin setup, source assignment, PNG delivery, history,
and last-good delivery after a source failure.

For a Docker smoke test, build a uniquely tagged image and use a fresh volume or
tmpfs for `/config`. Confirm the app runs as `node`, becomes healthy, and serves
the setup page, then remove the test container and its disposable storage.
