export const boards = [{
  id: 'seeed-ee04',
  name: 'Seeed XIAO ePaper Display Board EE04',
  chip: 'XIAO ESP32-S3 Plus',
  flash: {
    chip: 'ESP32-S3',
    files: [
      { name: 'bootloader.bin', address: 0x0 },
      { name: 'partitions.bin', address: 0x8000 },
      { name: 'boot-app.bin', address: 0xe000 },
      { name: 'application.bin', address: 0x10000 },
    ],
  },
  guideUrl: 'https://wiki.seeedstudio.com/epaper_ee04/',
  outputs: [{ id: 'display', label: 'Display' }],
  connectors: ['24-pin FPC', '50-pin FPC'],
  setup: 'Connect the panel to its matching port and set the physical jumper to the same pin count before powering on.',
}];

export function getBoard(id: string) {
  return boards.find(board => board.id === id);
}
