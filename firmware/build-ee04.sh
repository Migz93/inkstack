#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    echo "Usage: sh firmware/build-ee04.sh OUTPUT_DIR" >&2
    exit 2
fi

firmware_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
libraries="$(mktemp -d)"
trap 'rm -rf -- "$libraries"' EXIT

download_library() {
    repository="$1"
    revision="$2"
    target="$3"
    mkdir "$target"
    curl --fail --silent --show-error --retry 3 --location \
        "https://codeload.github.com/$repository/tar.gz/$revision" -o "$libraries/library.tar.gz"
    tar -xzf "$libraries/library.tar.gz" --strip-components=1 -C "$target"
}

download_library Seeed-Studio/Seeed_GFX2 9e3f50a3cd997a182dddafc96266a47e9e76c949 "$libraries/Seeed_GFX2"
download_library bitbank2/PNGdec 64f9f3bc11cc1acb49f5bce823baae6ece910ba6 "$libraries/PNGdec"

# PNGdec retains two decoded RGBA rows. The default buffer targets narrower screens.
"${ARDUINO_CLI:-arduino-cli}" compile --fqbn esp32:esp32:XIAO_ESP32S3_Plus:PSRAM=opi \
    --library "$libraries/Seeed_GFX2" --library "$libraries/PNGdec" \
    --build-property 'compiler.cpp.extra_flags=-DPNG_MAX_BUFFERED_PIXELS=8192' \
    --output-dir "$1" "$firmware_dir/inkstack_ee04"

install -m 644 "$libraries/Seeed_GFX2/LICENSE" "$1/Seeed_GFX2-LICENSE.txt"
install -m 644 "$libraries/PNGdec/LICENSE" "$1/PNGdec-LICENSE.txt"
