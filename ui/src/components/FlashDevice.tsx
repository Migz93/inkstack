import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type BoardProfile, type HardwareConnection } from '../lib/api';
import { flashFirmware, getSerial, provisionFirmware, type WifiSettings } from '../lib/usbFirmware';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

type Stage = 'setup' | 'selecting' | 'flashing' | 'provisioning' | 'verifying' | 'done';

function defaultServer() {
  const { hostname } = window.location;
  if (['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return '';
  return 'http://' + hostname + ':9305';
}

function wifiSettings(ssid: string, password: string, server: string): WifiSettings {
  const size = (value: string) => new TextEncoder().encode(value).length;
  if (size(ssid) < 1 || size(ssid) > 32 || size(password) > 64) {
    throw new Error('Check the Wi-Fi network name and password.');
  }
  let address: URL;
  try {
    address = new URL(server.trim());
  } catch {
    throw new Error('Enter the local Inkstack address the board can reach, including http:// and the port.');
  }
  if (address.protocol !== 'http:' || address.pathname !== '/' || address.search || address.hash ||
      address.username || address.password || ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)) {
    throw new Error('Use Inkstack’s local network HTTP address. The board needs to reach it from Wi-Fi.');
  }
  return { ssid, password, server: address.origin };
}

export function FlashDevice({ deviceId, board, alreadyPaired, onConnection }: {
  deviceId: string;
  board: BoardProfile;
  alreadyPaired: boolean;
  onConnection: (connection: HardwareConnection | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [server, setServer] = useState(defaultServer);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [stage, setStage] = useState<Stage>('setup');
  const [percentage, setPercentage] = useState(0);
  const [error, setError] = useState('');
  const [completedFlash, setCompletedFlash] = useState(false);
  const credential = useRef('');
  const busy = ['selecting', 'flashing', 'provisioning', 'verifying'].includes(stage);

  useEffect(() => {
    if (stage !== 'flashing') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stage]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const serial = getSerial();
    if (!serial || !window.isSecureContext || busy) return;
    setError('');
    try {
      const wifi = wifiSettings(ssid, password, server);
      setStage('selecting');
      const port = await serial.requestPort();

      if (!completedFlash) {
        setStage('flashing');
        await flashFirmware(port, board.id, board.flash, setPercentage);
        setCompletedFlash(true);
      }

      setStage('provisioning');
      await provisionFirmware(port, board.id, wifi, async () => {
        if (!credential.current) {
          credential.current = (await api.createDeviceCredential(deviceId, board.id)).credential;
        }
        return credential.current;
      });

      setStage('verifying');
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const connection = await api.getHardware(deviceId);
        onConnection(connection);
        if (connection?.lastSeenAt) {
          credential.current = '';
          setPassword('');
          setStage('done');
          return;
        }
        await new Promise(resolve => window.setTimeout(resolve, 1500));
      }
      setError('Wi-Fi settings were saved, but Inkstack has not seen the board yet. Check the network and Inkstack address, then retry Wi-Fi setup.');
      setStage('setup');
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'NotFoundError'
        ? 'Select the board’s USB port to continue.'
        : error instanceof Error ? error.message : 'USB setup failed.');
      setStage('setup');
    }
  }

  function close() {
    setOpen(false);
    setPassword('');
    setError('');
    setCompletedFlash(false);
    setStage('setup');
    setPercentage(0);
    credential.current = '';
  }

  if (!open) return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setOpen(true)}>Flash &amp; Pair</Button>
      <Button variant="outline" onClick={() => { setCompletedFlash(true); setOpen(true); }}>
        Set up Wi-Fi
      </Button>
    </div>
  );

  const supported = window.isSecureContext && !!getSerial();
  return (
    <section className="space-y-4 rounded-md border p-4" aria-label="Flash and pair">
      <h3 className="font-medium">Flash &amp; Pair</h3>
      {!supported ? (
        <p role="status" className="text-sm">
          Open Inkstack over HTTPS or localhost in desktop Chrome or Edge to use USB flashing.
        </p>
      ) : stage === 'done' ? (
        <p role="status" className="text-sm">The board is paired and has checked in to Inkstack.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted-foreground">Connect the EE04 to this computer with a USB data cable.</p>
          {completedFlash && <p className="text-sm text-muted-foreground">
            Use the board’s current USB port to send Wi-Fi settings to the installed Inkstack firmware.
          </p>}
          {!completedFlash && <p className="text-sm text-muted-foreground">
            Flashing installs Inkstack firmware on the selected board{alreadyPaired ? ' and replaces this device’s pairing' : ''}.
          </p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="flash-ssid">Wi-Fi network name</Label>
              <Input id="flash-ssid" value={ssid} onChange={event => setSsid(event.target.value)}
                required autoComplete="off" disabled={busy} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="flash-password">Wi-Fi password</Label>
              <Input id="flash-password" type="password" value={password} onChange={event => setPassword(event.target.value)}
                autoComplete="off" disabled={busy} />
            </div>
          </div>
          <details open={server ? undefined : true} className="space-y-2">
            <summary className="cursor-pointer text-sm">Board’s Inkstack address</summary>
            <Label htmlFor="flash-server" className="sr-only">Inkstack HTTP address</Label>
            <Input id="flash-server" type="url" placeholder="http://inkstack.local:9305"
              value={server} disabled={busy} onChange={event => setServer(event.target.value)} />
            <p className="text-sm text-muted-foreground">Use the address the board can reach on Wi-Fi.</p>
          </details>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {stage === 'flashing' && (
            <div className="space-y-1 text-sm">
              <label htmlFor="flash-progress">Writing firmware · {percentage}%</label>
              <progress id="flash-progress" max={100} value={percentage} className="block w-full" />
            </div>
          )}
          {stage === 'provisioning' && <p role="status" className="text-sm">Sending Wi-Fi settings over USB…</p>}
          {stage === 'verifying' && <p role="status" className="text-sm">Waiting for the first check-in…</p>}
          <Button type="submit" disabled={busy}>{completedFlash ? 'Connect USB and save Wi-Fi settings' : 'Select USB board and flash'}</Button>
        </form>
      )}
      <Button variant="outline" disabled={busy} onClick={close}>{stage === 'done' ? 'Done' : 'Close'}</Button>
    </section>
  );
}
