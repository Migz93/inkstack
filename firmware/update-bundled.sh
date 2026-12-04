#!/bin/sh
set -eu

: "${ARDUINO_DIRECTORIES_DATA:?Set ARDUINO_DIRECTORIES_DATA to the Arduino CLI data directory}"
firmware_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
temporary="$(mktemp -d)"
trap 'rm -rf -- "$temporary"' EXIT

if [ -z "${INKSTACK_ARDUINO_LIBRARIES:-}" ]; then
    export INKSTACK_ARDUINO_LIBRARIES="$temporary/libraries"
    sh "$firmware_dir/install-panel-libraries.sh" "$INKSTACK_ARDUINO_LIBRARIES"
fi

sh "$firmware_dir/build-ee04.sh" "$temporary/ee04"
sh "$firmware_dir/build-firebeetle.sh" "$temporary/firebeetle"

ee04="$firmware_dir/bundled/seeed-ee04/gdep073e01"
firebeetle="$firmware_dir/bundled/firebeetle-dual-spectra6"
install -d "$ee04" "$firebeetle"
install -m 644 "$temporary/ee04/inkstack_ee04.ino.bin" "$ee04/application.bin"
install -m 644 "$temporary/ee04/inkstack_ee04.ino.bootloader.bin" "$ee04/bootloader.bin"
install -m 644 "$temporary/ee04/inkstack_ee04.ino.partitions.bin" "$ee04/partitions.bin"
install -m 644 "$ARDUINO_DIRECTORIES_DATA/packages/esp32/hardware/esp32/3.3.11/tools/partitions/boot_app0.bin" \
    "$ee04/boot-app.bin"
for library in Seeed_GFX2 PNGdec; do
    install -m 644 "$temporary/ee04/$library-LICENSE.txt" "$ee04/$library-LICENSE.txt"
done
for name in application.bin bootloader.bin boot-app.bin partitions.bin Seeed_GFX2-LICENSE.txt PNGdec-LICENSE.txt Seeed-SenseCraft-HMI-LICENSE.txt; do
    install -m 644 "$temporary/firebeetle/firmware/$name" "$firebeetle/$name"
done
