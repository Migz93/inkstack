import type { BoardProfile, HardwareConnection } from '../lib/api';
import { Label } from './ui/label';

const fireBeetlePinLabels: Record<number, string> = {
  2: 'D9', 4: 'D12', 5: 'D8', 12: 'D13', 13: 'D7', 14: 'D6', 15: 'A4',
  18: 'SCK', 19: 'MISO', 21: 'SDA', 22: 'SCL', 23: 'MOSI', 25: 'D2', 26: 'D3', 27: 'D4',
  34: 'A2', 35: 'A3', 36: 'A0', 39: 'A1',
};

function fireBeetlePin(gpio: number) {
  const label = fireBeetlePinLabels[gpio];
  return 'GPIO ' + gpio + (label ? ' (' + label + ')' : '');
}

export type HardwareSelection = { boardId: string; panelId: string };

export function initialHardwareSelection(boards: BoardProfile[], connection: HardwareConnection | null): HardwareSelection {
  const board = connection ? boards.find(profile => profile.id === connection.boardId) : boards[0];
  return {
    boardId: connection?.boardId ?? board?.id ?? '',
    panelId: connection?.screenProfileId ?? board?.screens[0]?.id ?? '',
  };
}

export function HardwareProfiles({ id, boards, selection, onChange, disabled }: {
  id: string;
  boards: BoardProfile[];
  selection: HardwareSelection;
  onChange: (selection: HardwareSelection) => void;
  disabled?: boolean;
}) {
  const board = boards.find(profile => profile.id === selection.boardId);
  const panel = board?.screens.find(profile => profile.id === selection.panelId);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={id + '-board'}>Board</Label>
          <select id={id + '-board'} value={selection.boardId} disabled={disabled || !boards.length}
            className="block w-full rounded-md border bg-background p-2"
            onChange={event => {
              const selectedBoard = boards.find(profile => profile.id === event.target.value);
              onChange({ boardId: event.target.value, panelId: selectedBoard?.screens[0]?.id ?? '' });
            }}>
            {!board && <option value={selection.boardId}>{selection.boardId
              ? selection.boardId + ' (firmware unavailable)' : 'No boards available'}</option>}
            {boards.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </div>
        {board && <div className="min-w-0 space-y-2">
          <Label htmlFor={id + '-panel'}>Physical panel</Label>
          <select id={id + '-panel'} value={selection.panelId} disabled={disabled}
            className="block w-full rounded-md border bg-background p-2"
            onChange={event => onChange({ ...selection, panelId: event.target.value })}>
            {!panel && <option value={selection.panelId}>{selection.panelId
              ? selection.panelId + ' (firmware unavailable)' : 'No panels available'}</option>}
            {board.screens.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </div>}
      </div>
      {board && panel && <section aria-label="Display connection guide" className="space-y-2 rounded-md border p-3 text-sm">
        <h4 className="font-medium">Display connection guide</h4>
        <dl className="grid gap-2 break-words md:grid-cols-2">
          <div><dt className="text-muted-foreground">Board</dt><dd>{board.name} · {board.chip}</dd></div>
          <div><dt className="text-muted-foreground">Physical panel</dt><dd>{panel.name} · {panel.width} × {panel.height} · {panel.connector}</dd></div>
        </dl>
        <p>{board.setup}</p>
        {panel.wiring && <table className="w-full text-left">
          <caption className="sr-only">FireBeetle signal wiring</caption>
          <thead><tr><th scope="col">Signal</th><th scope="col">Display 1</th><th scope="col">Display 2</th></tr></thead>
          <tbody>{panel.wiring.map(row => <tr key={row.signal} className="border-t">
            <th scope="row" className="py-1 font-medium">{row.signal}</th>
            <td>{fireBeetlePin(row.display1)}</td>
            <td>{fireBeetlePin(row.display2)}</td>
          </tr>)}</tbody>
        </table>}
        {board.guideUrl && <a className="underline" href={board.guideUrl} target="_blank" rel="noreferrer">
          Board photos and wiring guide
        </a>}
      </section>}
    </div>
  );
}
