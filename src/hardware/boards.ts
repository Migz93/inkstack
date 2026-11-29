export const boards = [{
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
      files: [
        { name: 'bootloader.bin', address: 0x0 },
        { name: 'partitions.bin', address: 0x8000 },
        { name: 'boot-app.bin', address: 0xe000 },
        { name: 'application.bin', address: 0x10000 },
      ],
    },
  }],
  guideUrl: 'https://wiki.seeedstudio.com/epaper_ee04/',
  outputs: [{ id: 'display', label: 'Display' }],
  setup: 'Unplug USB and disconnect any battery before connecting the ribbon. Set the jumper to match the connector before powering on. USB-C is sufficient for setup.',
}];

export function getBoard(id: string) {
  return boards.find(board => board.id === id);
}
