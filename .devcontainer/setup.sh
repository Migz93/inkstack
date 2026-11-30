#!/bin/sh
set -eu
cd /workspaces/inkstack
marker="$HOME/.inkstack-setup"
test "$(node --version)" = "v$(cat .nvmrc)" || {
    echo 'Rebuild the development image to match .nvmrc.' >&2
    exit 1
}
for directory in node_modules ui/node_modules; do
    mountpoint -q "$directory" || {
        echo 'Separate disposable backend and UI dependency mounts are required.' >&2
        exit 1
    }
done
if test "${1:-}" = --check; then
    if ! { test -x node_modules/.bin/tsx && test -x ui/node_modules/.bin/vite &&
        test -f "$marker" && sha256sum --check --status "$marker"; }; then
        echo 'Dependencies are missing or stale; check use, then recreate with down/up.' >&2
        exit 1
    fi
else
    rm -f "$marker"
    npm ci
    npm ci --prefix ui
    ./node_modules/.bin/playwright install --only-shell chromium
    sha256sum package-lock.json ui/package-lock.json .nvmrc > "$marker"
fi
# Mirror the runtime image layout using disposable links to the source checkout.
mkdir -p "$APP_DIR" "$CONFIG_DIR"
ln -sfn /workspaces/inkstack/src/providers "$APP_DIR/providers"
ln -sfn /workspaces/inkstack/src/templates "$APP_DIR/templates"
ln -sfn /workspaces/inkstack/firmware/profiles "$APP_DIR/hardware-templates"
ln -sfn /workspaces/inkstack/migrations "$APP_DIR/migrations"
ln -sfn /workspaces/inkstack/ui "$APP_DIR/ui"
