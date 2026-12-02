import path from 'node:path';
import { hardwareOutputs, outputsForBoard } from './outputs.js';
import { getSetting } from '../db/repos/settingsRepo.js';
import { APP_DIR, CONFIG_DIR } from '../storage/paths.js';
import { customBuildPath, customFirmwareFile, fireBeetleBoardId, fireBeetleFirmwareFiles, fireBeetleSignals, firmwareFiles, hasBuiltFirmware, loadCustomProfiles, prebuiltFirmwareVersion } from './customProfiles.js';

const bundledDirectory = path.join(APP_DIR, 'bundled-hardware');
const profileDirectory = path.join(CONFIG_DIR, 'hardware');
const legacyBuildDirectory = path.join(CONFIG_DIR, 'hardware-builds');

interface HardwareScreen {
  id: string;
  name: string;
  width: number;
  height: number;
  connector: string;
  wiring?: { signal: string; display1: number; display2: number }[];
  flash: { chip: string; files: typeof firmwareFiles; version?: string };
}

interface Board {
  id: string;
  name: string;
  chip: string;
  screens: HardwareScreen[];
  guideUrl?: string;
  outputs: { id: string; label: string }[];
  setup: string;
}

const builtInBoards: Board[] = [{
  id: 'seeed-ee04',
  name: 'Seeed XIAO ePaper Display Board EE04',
  chip: 'XIAO ESP32-S3 Plus',
  screens: [{
    id: 'gdep073e01',
    name: 'GooDisplay GDEP073E01 · 7.3-inch Spectra 6',
    width: 800,
    height: 480,
    connector: '50-pin FPC',
    flash: {
      chip: 'ESP32-S3',
      files: firmwareFiles,
    },
  }],
  guideUrl: 'https://wiki.seeedstudio.com/epaper_ee04/',
  outputs: hardwareOutputs,
  setup: 'Unplug USB and disconnect any battery before connecting the ribbon. Set the jumper to match the connector before powering on. USB-C is sufficient for setup.',
}];

function catalog() {
  const boards = builtInBoards.map(board => ({ ...board, screens: [...board.screens] }));
  const readPackageFile = new Map<HardwareScreen, (file: string) => Buffer>();
  const targets = new Map<string, string>([['seeed-ee04', 'xiao-esp32-s3-plus']]);
  const packageRoots = getSetting('allowCustomHardware') ? [bundledDirectory, profileDirectory] : [bundledDirectory];
  for (const root of packageRoots) {
    for (const profile of loadCustomProfiles(root)) {
      const { board, screen } = profile.manifest;
      const target = targets.get(board.id);
      if (target && target !== board.target) continue;
      const directory = path.join(root, profile.name, 'firmware');
      const version = prebuiltFirmwareVersion(directory, profile);
      let build = version ? { root, directory, version } : undefined;
      if (!build && (profile.source || profile.manifest.driver === 'seeed-spectra6')) {
        const candidates = [{ root, directory: customBuildPath(root, profile) }];
        if (root === profileDirectory) {
          candidates.push({ root: legacyBuildDirectory, directory: path.join(legacyBuildDirectory, profile.name, profile.version) });
        }
        const legacy = candidates.find(candidate => hasBuiltFirmware(candidate.directory));
        if (legacy) build = { ...legacy, version: profile.version };
      }
      if (!build) continue;

      const fireBeetle = board.target === fireBeetleBoardId;
      const chip = fireBeetle ? 'ESP32' : 'ESP32-S3';
      let entry = boards.find(item => item.id === board.id);
      if (!entry) {
        entry = {
          id: board.id, name: board.name, chip, screens: [],
          outputs: outputsForBoard(board.id),
          setup: fireBeetle
            ? 'Disconnect USB and the battery before wiring. Connect board ground to both adapters. Check each adapter’s supply voltage and ribbon orientation against its markings and manual.'
            : 'Disconnect power before connecting the display. Follow the wiring supplied with the hardware package.',
        };
        boards.push(entry);
        targets.set(board.id, board.target);
      }
      if (entry.screens.some(item => item.id === screen.id)) continue;
      const files = fireBeetle ? fireBeetleFirmwareFiles : firmwareFiles;
      const wiring = fireBeetle ? fireBeetleSignals.map(signal => ({
        signal, display1: profile.manifest.pins['D1_' + signal], display2: profile.manifest.pins['D2_' + signal],
      })) : undefined;
      const option = { ...screen, wiring, flash: { chip, files, version: build.version } };
      entry.screens.push(option);
      readPackageFile.set(option, file => customFirmwareFile(build.root, build.directory, file));
    }
  }
  return { boards, readPackageFile };
}

export function getBoards() {
  return catalog().boards;
}

export function getBoard(id: string) {
  return getBoards().find(board => board.id === id);
}

export function resolveFirmware(boardId: string, screenId: string | undefined, file: string, version: unknown) {
  const { boards, readPackageFile } = catalog();
  const board = boards.find(item => item.id === boardId);
  const screen = screenId ? board?.screens.find(item => item.id === screenId) : board?.screens[0];
  const selectedFile = screen?.flash.files.find(entry => entry.name === file);
  if (!board || !screen || !selectedFile || screen.flash.version !== version) return null;
  const readFirmware = readPackageFile.get(screen);
  return readFirmware
    ? { bytes: () => readFirmware(selectedFile.name) }
    : { file: selectedFile.name, root: path.join(APP_DIR, 'firmware', board.id, screen.id) };
}
