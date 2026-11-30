import { execFile } from 'node:child_process';
import { chmod, copyFile, cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { customBuildPath, fireBeetleBoardId, fireBeetleOutputs, firmwareFiles, hasBuiltFirmware, loadCustomProfiles, type CustomProfile } from './customProfiles.js';

const exec = promisify(execFile);
const packages = '/packages';
const sketch = '/src/inkstack_ee04';
const libraries = '/opt/inkstack-libraries';
const bootApp = '/opt/arduino/data/packages/esp32/hardware/esp32/3.3.11/tools/partitions/boot_app0.bin';

async function compile(profile: CustomProfile) {
  const { board, screen, pins } = profile.manifest;
  const fireBeetle = board.target === fireBeetleBoardId;
  const outputs = fireBeetle ? fireBeetleOutputs.map(output => output.id) : ['display'];
  const temporary = await mkdtemp('/tmp/inkstack-hardware-');
  const source = path.join(temporary, 'inkstack_ee04');
  const binaries = path.join(temporary, 'output');
  const destination = customBuildPath(packages, profile);
  const parent = path.dirname(destination);
  let pending: string | undefined;
  try {
    await cp(sketch, source, { recursive: true });
    await writeFile(path.join(source, 'BoardProfile.h'), [
      '#pragma once',
      'constexpr char BOARD_ID[] = "' + board.id + '";',
      'constexpr const char *BOARD_OUTPUTS[] = { ' + outputs.map(id => JSON.stringify(id)).join(', ') + ' };',
      ...(fireBeetle ? ['#define INKSTACK_FILE_PANEL'] : []),
      ...Object.entries(pins).map(([key, gpio]) => 'constexpr int GPIO_' + key + ' = ' + gpio + ';'),
      '',
    ].join('\n'));
    const panelHeader = ['#pragma once', '#include <Arduino.h>',
      'constexpr int PANEL_WIDTH = ' + screen.width + ';',
      'constexpr int PANEL_HEIGHT = ' + screen.height + ';',
      'bool refreshPanel(uint8_t *png, int size, bool lowBattery);',
      ...(fireBeetle ? [
        'bool refreshPanelFile(const char *filename, size_t output, bool lowBattery);',
      ] : []), ''].join('\n');
    await writeFile(path.join(source, 'Panel.h'), panelHeader);
    if (profile.source) await writeFile(path.join(source, 'DisplayDriver.cpp'), profile.source);
    if (fireBeetle) {
      // Retain Arduino's 4 MiB partition offsets. Reserve its filesystem for image scratch space.
      await writeFile(path.join(source, 'partitions.csv'), [
        '# Name, Type, SubType, Offset, Size',
        'nvs,data,nvs,0x9000,0x5000',
        'otadata,data,ota,0xe000,0x2000',
        'app0,app,ota_0,0x10000,0x140000',
        'app1,app,ota_1,0x150000,0x140000',
        'inktmp,data,littlefs,0x290000,0x160000',
        'coredump,data,coredump,0x3f0000,0x10000',
        '',
      ].join('\n'));
    }

    const psram = board.psram === 'qspi' ? 'enabled' : board.psram;
    const targets = {
      'xiao-esp32-s3-plus': 'esp32:esp32:XIAO_ESP32S3_Plus:PSRAM=' + psram,
      'esp32-s3': 'esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=cdc,PSRAM=' + psram,
      'firebeetle-esp32-e': 'esp32:esp32:firebeetle32',
    };
    const fqbn = targets[board.target];
    await exec('arduino-cli', ['compile', '--fqbn', fqbn, '--jobs', '2',
      '--library', path.join(libraries, 'Seeed_GFX2'), '--library', path.join(libraries, 'PNGdec'),
      '--build-property', 'compiler.cpp.extra_flags=-DPNG_MAX_BUFFERED_PIXELS=16384',
      '--output-dir', binaries, source,
    ], { timeout: 480_000, maxBuffer: 256 * 1024 });

    await mkdir(parent, { recursive: true });
    if (!lstatSync(parent).isDirectory()) throw new Error('Invalid build directory');
    if (hasBuiltFirmware(destination)) return;
    pending = await mkdtemp(path.join(parent, '.build-'));
    for (const { name } of firmwareFiles) {
      const file = name === 'boot-app.bin' ? bootApp : path.join(binaries, 'inkstack_ee04.ino.' +
        (name === 'application.bin' ? 'bin' : name));
      await copyFile(file, path.join(pending, name));
      await chmod(path.join(pending, name), 0o644);
    }
    for (const library of ['Seeed_GFX2', 'PNGdec']) {
      await copyFile(path.join(libraries, library, 'LICENSE'), path.join(pending, library + '-LICENSE.txt'));
    }
    await chmod(pending, 0o755);
    try {
      await rename(pending, destination);
    } catch (error) {
      if (hasBuiltFirmware(destination)) return;
      throw error;
    }
    pending = undefined;
    console.log('Built firmware for ' + profile.name);
  } finally {
    await rm(temporary, { recursive: true, force: true });
    if (pending) await rm(pending, { recursive: true, force: true });
  }
}

const [name, extra] = process.argv.slice(2);
if (!name || extra !== undefined || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(name)) {
  console.error('Usage: firmware-builder <profile-directory-name>');
  process.exitCode = 2;
} else {
  try {
    const profile = loadCustomProfiles(packages, (invalidName, error) => {
      if (invalidName === name) throw error;
    }).find(candidate => candidate.name === name);
    if (!profile) throw new Error('No profile directory named ' + name + ' in ' + packages);
    const destination = customBuildPath(packages, profile);
    if (hasBuiltFirmware(destination)) {
      console.log('Firmware already built for ' + name);
    } else {
      console.log('Building firmware for ' + name);
      await compile(profile);
    }
    console.log('Firmware bundle: ' + destination);
  } catch (error) {
    const details = (error as { stderr?: string }).stderr;
    console.error('Could not build firmware for ' + name, details?.slice(-4000) || String(error));
    process.exitCode = 1;
  }
}
