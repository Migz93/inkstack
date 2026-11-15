# Deployment

Inkstack listens on container port 9305. Map that port to a free port on the
host. Use a fresh Docker volume mounted at `/config` for a new installation.
The runtime process runs as `node`. For a bind mount, ensure the mounted
directory is writable by UID and GID 1000.

The config volume contains the SQLite database, current images, history, fonts,
and custom plugins. Use a different volume for every instance. When serving an
existing site behind a reverse proxy, forward both the UI and API under one
origin.

Screen image URLs are share links. Limit access to the intended network or
clients, and use HTTPS for the UI when access crosses an untrusted network.
