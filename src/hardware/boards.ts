export const boards = [{
  id: 'seeed-ee04',
  name: 'Seeed XIAO ePaper Display Board EE04',
  chip: 'XIAO ESP32-S3 Plus',
  guideUrl: 'https://wiki.seeedstudio.com/epaper_ee04/',
  outputs: [{ id: 'display', label: 'Display' }],
  connectors: ['24-pin FPC', '50-pin FPC'],
  setup: 'Connect the panel to its matching port and set the physical jumper to the same pin count before powering on.',
}];

export function getBoard(id: string) {
  return boards.find(board => board.id === id);
}
