#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    echo "Usage: sh firmware/build-firebeetle.sh OUTPUT_DIR" >&2
    exit 2
fi

firmware_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
profile="$firmware_dir/profiles/firebeetle-dual-spectra6"
libraries="$INKSTACK_ARDUINO_LIBRARIES"
package="$1"
temporary="$(mktemp -d)"
trap 'rm -rf -- "$temporary"' EXIT
sketch="$temporary/inkstack_ee04"
binaries="$temporary/binaries"

cp -R "$firmware_dir/inkstack_ee04" "$sketch"
cp "$profile/driver.cpp" "$sketch/DisplayDriver.cpp"

# Derive the fixed board's pin constants from the wiring shown in Flash & Pair.
node - "$profile/profile.json" > "$sketch/BoardProfile.h" <<'JS'
const { pins } = require(process.argv[2]);
console.log(`#pragma once
#define INKSTACK_FILE_PANEL
#define INKSTACK_HAS_BATTERY_ADC
#define INKSTACK_BATTERY_ADC_RIPPLE_CHECK
constexpr int BATTERY_ADC_PIN = 34;
constexpr char BOARD_ID[] = "firebeetle-esp32-e";
constexpr const char *BOARD_OUTPUTS[] = { "display-1", "display-2" };`);
for (const [name, gpio] of Object.entries(pins)) {
  console.log(`constexpr int GPIO_${name} = ${gpio};`);
}
JS
cat >> "$sketch/Panel.h" <<'HEADER'

bool refreshPanelFile(const char *filename, size_t output, bool lowBattery);
HEADER
# Retain the 4 MiB flash offsets and use the filesystem for image scratch space.
cat > "$sketch/partitions.csv" <<'PARTITIONS'
# Name, Type, SubType, Offset, Size
nvs,data,nvs,0x9000,0x5000
otadata,data,ota,0xe000,0x2000
app0,app,ota_0,0x10000,0x140000
app1,app,ota_1,0x150000,0x140000
inktmp,data,littlefs,0x290000,0x160000
coredump,data,coredump,0x3f0000,0x10000
PARTITIONS

"${ARDUINO_CLI:-arduino-cli}" compile --fqbn esp32:esp32:firebeetle32 --jobs 2 \
    --library "$libraries/Seeed_GFX2" --library "$libraries/PNGdec" \
    --build-property 'compiler.cpp.extra_flags=-DPNG_MAX_BUFFERED_PIXELS=16384' \
    --output-dir "$binaries" "$sketch"

install -Dm 644 "$profile/profile.json" "$package/profile.json"
install -Dm 644 "$binaries/inkstack_ee04.ino.bin" "$package/firmware/application.bin"
install -m 644 "$binaries/inkstack_ee04.ino.bootloader.bin" "$package/firmware/bootloader.bin"
install -m 644 "$binaries/inkstack_ee04.ino.partitions.bin" "$package/firmware/partitions.bin"
install -m 644 "$ARDUINO_DIRECTORIES_DATA/packages/esp32/hardware/esp32/3.3.11/tools/partitions/boot_app0.bin" \
    "$package/firmware/boot-app.bin"
for library in Seeed_GFX2 PNGdec; do
    install -m 644 "$libraries/$library/LICENSE" "$package/firmware/$library-LICENSE.txt"
done
install -m 644 "$firmware_dir/bundled/seeed-ee04/gdep073e01/Seeed-SenseCraft-HMI-LICENSE.txt" \
    "$package/firmware/Seeed-SenseCraft-HMI-LICENSE.txt"
