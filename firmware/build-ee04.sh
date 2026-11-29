#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    echo "Usage: sh firmware/build-ee04.sh OUTPUT_DIR" >&2
    exit 2
fi

firmware_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
libraries="${INKSTACK_ARDUINO_LIBRARIES:-}"
if [ -z "$libraries" ]; then
    libraries="$(mktemp -d)"
    trap 'rm -rf -- "$libraries"' EXIT
    sh "$firmware_dir/install-panel-libraries.sh" "$libraries"
fi

# PNGdec retains two decoded RGBA rows. The default buffer targets narrower screens.
"${ARDUINO_CLI:-arduino-cli}" compile --fqbn esp32:esp32:XIAO_ESP32S3_Plus:PSRAM=opi \
    --library "$libraries/Seeed_GFX2" --library "$libraries/PNGdec" \
    --build-property 'compiler.cpp.extra_flags=-DPNG_MAX_BUFFERED_PIXELS=16384' \
    --output-dir "$1" "$firmware_dir/inkstack_ee04"

install -m 644 "$libraries/Seeed_GFX2/LICENSE" "$1/Seeed_GFX2-LICENSE.txt"
install -m 644 "$libraries/PNGdec/LICENSE" "$1/PNGdec-LICENSE.txt"
