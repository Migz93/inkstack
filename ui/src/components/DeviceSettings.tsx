import { useState, type FormEvent } from 'react';
import { api, type Device } from '../lib/api';
import { FontPicker } from './FontPicker';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

interface Props {
  device: Device;
  fonts: string[];
  onSaved: () => Promise<void>;
}

export function DeviceSettings({ device, fonts, onSaved }: Props) {
  const [name, setName] = useState(device.name);
  const [font, setFont] = useState(device.defaultFontFamily);
  const [schedule, setSchedule] = useState(device.scheduleMode);
  const [smartGeneration, setSmartGeneration] = useState(device.smartGeneration);
  const [cron, setCron] = useState(device.scheduleCron ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.updateDevice(device.id, {
        name: name.trim(),
        defaultFontFamily: font.trim() || 'sans-serif',
        smartGeneration,
        scheduleMode: schedule,
        scheduleCron: schedule === 'override' ? cron.trim() : null,
      });
      await onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save device settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="device-name">Device name</Label>
        <Input id="device-name" required value={name} onChange={event => setName(event.target.value)} />
      </div>
      <FontPicker id="device-font" label="Default font" fonts={fonts} value={font} disabled={saving} onChange={setFont} />
      <div className="space-y-2">
        <Label htmlFor="device-schedule">Generation schedule</Label>
        <select id="device-schedule" className="block rounded-md border bg-background p-2"
          value={schedule} onChange={event => setSchedule(event.target.value === 'override' ? 'override' : 'global')}>
          <option value="global">Use global schedule</option>
          <option value="override">Set a device schedule</option>
        </select>
      </div>
      {schedule === 'override' && (
        <div className="space-y-2">
          <Label htmlFor="device-cron">Cron expression</Label>
          <Input id="device-cron" required placeholder="0 */6 * * *" value={cron}
            onChange={event => setCron(event.target.value)} />
        </div>
      )}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <input id="device-smart-generation" type="checkbox" checked={smartGeneration}
            aria-describedby="device-smart-generation-help" onChange={event => setSmartGeneration(event.target.checked)} />
          <Label htmlFor="device-smart-generation">Smart generation</Label>
        </div>
        <p id="device-smart-generation-help" className="text-sm text-muted-foreground">
          Generate screens about five minutes before the paired board’s reported wake.
          The fixed schedule applies when there’s no upcoming wake estimate.
        </p>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save device settings'}</Button>
    </form>
  );
}
