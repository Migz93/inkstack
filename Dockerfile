FROM node:22.23.5-bookworm AS backend
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22.23.5-bookworm AS frontend
WORKDIR /app/ui
COPY ui/package*.json ./
RUN npm ci
COPY ui ./
COPY src/types/pluginManifests.ts src/types/calendarFeedColours.ts src/types/hardwareNetwork.ts src/types/aiImages.ts /app/src/types/
RUN npm run build

FROM node:22.23.5-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=9305 CONFIG_DIR=/config APP_DIR=/app \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=backend /app/node_modules ./node_modules
COPY --from=backend /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY src/providers ./providers
COPY src/templates ./templates
COPY fonts ./fonts
COPY --from=frontend /app/ui/dist ./ui/dist
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
       zlib1g libzstd1 libpam0g libpam-modules libpam-modules-bin libpam-runtime \
    && apt-get install -y --no-install-recommends python3-smbc \
    && rm -rf /var/lib/apt/lists/*
RUN ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && install -d -o node -g node -m 700 /config \
    && chmod -R a+rX /ms-playwright \
    && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx
COPY firmware/bundled/seeed-ee04 ./firmware/seeed-ee04
COPY firmware/profiles/firebeetle-dual-spectra6/profile.json ./bundled-hardware/firebeetle-dual-spectra6/profile.json
COPY firmware/bundled/firebeetle-dual-spectra6 ./bundled-hardware/firebeetle-dual-spectra6/firmware
USER node
EXPOSE 9305
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s \
    CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => { if (!r.ok) process.exitCode = 1 }).catch(() => { process.exitCode = 1 })"
CMD ["node", "dist/index.js"]
