#!/bin/sh
set -eu

libraries="$1"
mkdir -p "$libraries"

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
rm -- "$libraries/library.tar.gz"
