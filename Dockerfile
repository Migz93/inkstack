FROM --platform=$BUILDPLATFORM node:22.23.5-bookworm AS firmware-toolchain
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino/data \
    ARDUINO_DIRECTORIES_DOWNLOADS=/opt/arduino/downloads \
    ARDUINO_DIRECTORIES_USER=/opt/arduino/user \
    ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS=https://espressif.github.io/arduino-esp32/package_esp32_index.json
RUN set -eu; \
    case "$(uname -m)" in x86_64) asset=Linux_64bit ;; aarch64) asset=Linux_ARM64 ;; *) exit 1 ;; esac; \
    curl --fail --silent --show-error --retry 3 --location \
      "https://downloads.arduino.cc/arduino-cli/arduino-cli_1.2.2_$asset.tar.gz" -o /tmp/arduino-cli.tar.gz; \
    tar -xzf /tmp/arduino-cli.tar.gz -C /usr/local/bin arduino-cli; \
    arduino-cli core update-index; \
    arduino-cli core install esp32:esp32@3.3.11; \
    arduino-cli lib install ArduinoJson@7.4.2
COPY firmware/install-panel-libraries.sh /src/install-panel-libraries.sh
RUN sh /src/install-panel-libraries.sh /opt/inkstack-libraries
ENV INKSTACK_ARDUINO_LIBRARIES=/opt/inkstack-libraries
COPY --chown=node:node firmware/inkstack_ee04 /src/inkstack_ee04

FROM firmware-toolchain AS firmware
COPY firmware/build-ee04.sh /src/build-ee04.sh
RUN sh /src/build-ee04.sh /tmp/ee04 \
    && install -d /out/seeed-ee04/gdep073e01 \
    && install -m 644 /tmp/ee04/inkstack_ee04.ino.bootloader.bin /out/seeed-ee04/gdep073e01/bootloader.bin \
    && install -m 644 /tmp/ee04/inkstack_ee04.ino.partitions.bin /out/seeed-ee04/gdep073e01/partitions.bin \
    && install -m 644 /opt/arduino/data/packages/esp32/hardware/esp32/3.3.11/tools/partitions/boot_app0.bin /out/seeed-ee04/gdep073e01/boot-app.bin \
    && install -m 644 /tmp/ee04/inkstack_ee04.ino.bin /out/seeed-ee04/gdep073e01/application.bin \
    && install -m 644 /tmp/ee04/*-LICENSE.txt /out/seeed-ee04/gdep073e01/

FROM node:22.23.5-bookworm AS backend
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM firmware-toolchain AS firmware-builder
WORKDIR /app
COPY --from=backend /app/node_modules/zod ./node_modules/zod
COPY --from=backend /app/dist/hardware/customProfiles.js /app/dist/hardware/firmwareBuilder.js ./dist/hardware/
COPY package.json ./
ENV HOME=/tmp
USER node
ENTRYPOINT ["node", "dist/hardware/firmwareBuilder.js"]

FROM firmware-builder AS firebeetle-firmware
COPY --chown=node:node firmware/profiles/firebeetle-dual-spectra6 /packages/firebeetle-dual-spectra6
RUN --network=none node dist/hardware/firmwareBuilder.js firebeetle-dual-spectra6

FROM node:22.23.5-bookworm AS frontend
WORKDIR /app/ui
COPY ui/package*.json ./
RUN npm ci
COPY ui ./
COPY src/types/pluginManifests.ts src/types/calendarFeedColours.ts src/types/hardwareNetwork.ts /app/src/types/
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
COPY --from=frontend /app/ui/dist ./ui/dist
RUN apt-get update && apt-get install -y --no-install-recommends python3-smbc \
    && rm -rf /var/lib/apt/lists/*
RUN ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && install -d -o node -g node -m 700 /config \
    && chmod -R a+rX /ms-playwright \
    && rm -rf /var/lib/apt/lists/*
COPY --from=firmware /out ./firmware
COPY --from=firebeetle-firmware /packages ./bundled-hardware
USER node
EXPOSE 9305
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s \
    CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => { if (!r.ok) process.exitCode = 1 }).catch(() => { process.exitCode = 1 })"
CMD ["node", "dist/index.js"]
