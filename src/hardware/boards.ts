import path from 'node:path';
import { hardwareOutputs } from './outputs.js';
import { getSetting } from '../db/repos/settingsRepo.js';
import { APP_DIR, CONFIG_DIR } from '../storage/paths.js';
import { customFirmwareFile, firmwareFiles, hasBuiltFirmware, loadCustomProfiles, type CustomProfile } from './customProfiles.js';

const profileDirectory = path.join(CONFIG_DIR, 'hardware');
const buildDirectory = path.join(CONFIG_DIR, 'hardware-builds');

interface HardwareScreen {
  id: string;
  name: string;
  width: number;
  height: number;
  connector: string;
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
  const custom = new Map<HardwareScreen, CustomProfile>();
  if (getSetting('allowCustomHardware')) {
    const targets = new Map<string, string>([['seeed-ee04', 'xiao-esp32-s3-plus']]);
    for (const profile of loadCustomProfiles(profileDirectory)) {
      const { board, screen } = profile.manifest;
      const target = targets.get(board.id);
      if (target && target !== board.target) continue;
      if (!hasBuiltFirmware(buildDirectory, profile)) continue;

      let entry = boards.find(item => item.id === board.id);
      if (!entry) {
        entry = {
          id: board.id, name: board.name, chip: 'ESP32-S3', screens: [],
          outputs: hardwareOutputs,
          setup: 'Disconnect power before connecting the display. Follow the wiring supplied with the hardware package.',
        };
        boards.push(entry);
        targets.set(board.id, board.target);
      }
      if (entry.screens.some(item => item.id === screen.id)) continue;
      const option = { ...screen, flash: { chip: 'ESP32-S3', files: firmwareFiles, version: profile.version } };
      entry.screens.push(option);
      custom.set(option, profile);
    }
  }
  return { boards, custom };
}

export function getBoards() {
  return catalog().boards;
}

export function getBoard(id: string) {
  return getBoards().find(board => board.id === id);
}

export function resolveFirmware(boardId: string, screenId: string | undefined, file: string, version: unknown) {
  const { boards, custom } = catalog();
  const board = boards.find(item => item.id === boardId);
  const screen = screenId ? board?.screens.find(item => item.id === screenId) : board?.screens[0];
  if (!board || !screen || !screen.flash.files.some(entry => entry.name === file) || screen.flash.version !== version) return null;
  const profile = custom.get(screen);
  return profile
    ? { bytes: () => customFirmwareFile(buildDirectory, profile, file) }
    : { path: path.resolve(APP_DIR, 'firmware', board.id, screen.id, file) };
}
