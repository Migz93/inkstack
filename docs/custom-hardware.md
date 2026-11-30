# Custom hardware profiles

Inkstack ships firmware for the [EE04 with GooDisplay](ee04-setup.md) and the
[FireBeetle with two Spectra 6 panels](firebeetle-setup.md). For other supported
board and panel combinations, supply firmware you compiled separately.

## Install a Package

Put the complete package directory under `/config/hardware`. With the
Compose hardware override, use `./hardware-profiles` on the host or set
`INKSTACK_HARDWARE_PROFILES` to a different directory. The runtime reads that
one mount. The package and its contents must be readable by UID 1000.

```text
hardware/
└── my-panel/
    ├── profile.json
    └── firmware/
        ├── application.bin
        ├── bootloader.bin
        ├── boot-app.bin
        ├── partitions.bin
        └── library licence files, as applicable
```

Create the host hardware directory, then start Inkstack with the Compose override.

```sh
mkdir -p hardware-profiles
docker compose -f docker-compose.yml -f docker-compose.hardware.yml up -d --build inkstack
```

In **Settings → General → Custom Plugins**, enable **Allow custom hardware
profiles** and save. Open **Hardware → Flash** to choose the installed board
and panel. Flash & Pair lists packages with a valid profile and all four
flash files. Supply the firmware that matches the board, wiring and panel
in the profile. Firmware runs on the board and can access its Wi-Fi settings
and pairing credential.

For an earlier split installation, copy
`hardware-builds/<package>/<build fingerprint>` into
`hardware/<package>/firmware/<build fingerprint>` and keep the fingerprint
directory name. Once the new package works, the legacy mount can be removed
from your local Compose override. Inkstack still reads the earlier layout
when its old directory is available. It prefers the four files directly under
a package’s `firmware/` directory when both layouts are present.

## Create a Profile

Add a directory with a unique lowercase ID under the profiles directory. For
example, `hardware-profiles/my-panel/profile.json` can contain:

```json
{
  "version": 1,
  "board": {
    "id": "my-esp32-s3",
    "name": "My ESP32-S3 carrier",
    "target": "esp32-s3",
    "psram": "opi"
  },
  "screen": {
    "id": "my-panel",
    "name": "My e-paper panel",
    "width": 400,
    "height": 300,
    "connector": "SPI header"
  },
  "pins": { "SCK": 12, "MOSI": 11, "CS": 10, "BUSY": 9, "RESET": 8, "DC": 7 }
}
```

Use `esp32-s3` for the generic ESP32-S3 target with native USB Serial enabled, or
`xiao-esp32-s3-plus` for Seeed's XIAO target. Select the installed PSRAM type
`opi`, `qspi` (generic target), or `disabled`. Without PSRAM, only images that fit
the board's available internal memory can be downloaded. Use physical GPIO
numbers that match the compiled firmware. The active dimensions must match
the dimensions of the Inkstack screen assigned to the panel.

Compile firmware for the selected board and panel using your own toolchain.
To use Inkstack's Flash & Pair wizard, the firmware must support its USB setup
protocol and [device API](architecture.md#device-integration). The default
`pins` value is empty. Include the full wiring for a dual-panel FireBeetle
profile so Flash & Pair can display it. The firmware itself controls the GPIOs.

Use the flash images for the selected chip, with partitions at `0x8000`,
the boot app at `0xe000`, and the application at `0x10000`. The bootloader
offset is `0x0` on ESP32-S3 and `0x1000` on the FireBeetle ESP32-E.
