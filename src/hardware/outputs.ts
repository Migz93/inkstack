import { fireBeetleBoardId, fireBeetleOutputs } from './customProfiles.js';

export const hardwareOutputs = [{ id: 'display', label: 'Display' }];

export function outputsForBoard(boardId: string) {
  return boardId === fireBeetleBoardId ? fireBeetleOutputs : hardwareOutputs;
}
