import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api, type BoardProfile, type WiringBuildPlan, type WiringTemplate } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

type Draft = {
  template: string;
  id: string;
  name: string;
  pins: Record<string, string>;
  profilesDir: string;
  buildsDir: string;
};

function initialDraft(template: WiringTemplate): Draft {
  return {
    template: template.id,
    id: (template.id.split(':')[1] ?? '').slice(0, 41) + '-custom',
    name: template.panel.slice(0, 113) + ' custom',
    pins: Object.fromEntries(Object.entries(template.pins).map(([key, value]) => [key, String(value)])),
    profilesDir: './hardware-profiles',
    buildsDir: './hardware-builds',
  };
}

export function WiringEditor({ onBuildReady }: {
  onBuildReady: (boards: BoardProfile[], plan: WiringBuildPlan) => void;
}) {
  const controlId = useId();
  const commandField = useRef<HTMLTextAreaElement>(null);
  const [templates, setTemplates] = useState<WiringTemplate[]>();
  const [draft, setDraft] = useState<Draft>();
  const [plan, setPlan] = useState<WiringBuildPlan>();
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.getWiringTemplates(controller.signal).then(result => {
      setEnabled(result.enabled);
      setTemplates(result.templates);
      if (result.templates[0]) setDraft(initialDraft(result.templates[0]));
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not load wiring templates. Close and reopen the editor to retry.');
    });
    return () => controller.abort();
  }, []);

  function updateDraft(next: Draft) {
    setDraft(next);
    setPlan(undefined);
    setError('');
    setStatus('');
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setPlan(undefined);
    setError('');
    setStatus('');
    try {
      setPlan(await api.createWiringBuildPlan({
        ...draft, pins: Object.fromEntries(Object.entries(draft.pins).map(([key, value]) => [key, Number(value)])),
      }));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not generate the build command.');
    } finally {
      setBusy(false);
    }
  }

  async function copyCommand() {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(plan.command);
      setStatus('Build command copied.');
    } catch {
      commandField.current?.focus();
      commandField.current?.select();
      setStatus('Command selected. Use your browser’s Copy shortcut.');
    }
  }

  async function checkBuild() {
    if (!plan) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const boards = await api.getBoardProfiles();
      const panel = boards.find(board => board.id === plan.boardId)?.screens.find(screen => screen.id === plan.panelId);
      if (panel?.flash.version !== plan.version) {
        setStatus('This build is not available yet. Check the command output and confirm the folders match Inkstack’s mounts.');
        return;
      }
      onBuildReady(boards, plan);
      setStatus('Firmware is ready and selected in Flash & Pair.');
    } catch {
      setError('Could not check for the compiled firmware.');
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) return <p className="text-sm">In Settings → General → Custom Plugins, save Allow custom hardware profiles, then reopen this editor.</p>;
  if (error && !templates) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!templates) return <p role="status" className="text-sm">Loading wiring templates…</p>;
  if (!draft) return <p className="text-sm">Install a source-driver profile with GPIO pins to use it as a wiring template.</p>;

  function field(key: 'name' | 'id' | 'profilesDir' | 'buildsDir', label: string, maxLength: number, pattern?: string) {
    const id = controlId + '-' + key;
    return <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required maxLength={maxLength} pattern={pattern} value={draft![key]}
        onChange={event => updateDraft({ ...draft!, [key]: event.target.value })} />
    </div>;
  }

  return <div className="space-y-3">
    <form onSubmit={generate} className="space-y-3">
      <fieldset disabled={busy} className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor={controlId + '-template'}>Board and panel template</Label>
          <select id={controlId + '-template'} value={draft.template} className="block w-full rounded-md border bg-background p-2"
            onChange={event => {
              const template = templates.find(item => item.id === event.target.value);
              if (template) updateDraft({ ...initialDraft(template), profilesDir: draft.profilesDir, buildsDir: draft.buildsDir });
            }}>
            {templates.map(template => <option key={template.id} value={template.id}>
              {template.board} · {template.panel}{template.id.startsWith('bundled:') ? ' (bundled)' : ''}
            </option>)}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('name', 'Profile name', 120)}
          {field('id', 'Profile ID', 48, '[a-z0-9][a-z0-9\\-]{0,47}')}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">GPIO wiring</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Object.entries(draft.pins).map(([signal, value]) => {
              const id = controlId + '-' + signal;
              const label = signal.replace(/^D([12])_/, 'Display $1 ');
              return <div key={signal} className="space-y-1">
                <Label htmlFor={id}>{label}</Label>
                <Input id={id} type="number" required min={0} max={48} step={1} value={value}
                  onChange={event => updateDraft({ ...draft, pins: { ...draft.pins, [signal]: event.target.value } })} />
              </div>;
            })}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('profilesDir', 'Docker host profile folder', 512)}
          {field('buildsDir', 'Docker host build folder', 512)}
        </div>
        <p className="text-sm text-muted-foreground">Use the host folders Inkstack reads as hardware and hardware-builds. Run the command from the matching Inkstack checkout on a Linux Docker host.</p>
        <Button type="submit" variant="outline">Generate Docker command</Button>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {plan && <div className="space-y-2">
      <Label htmlFor={controlId + '-command'}>Docker build command</Label>
      <textarea ref={commandField} id={controlId + '-command'} readOnly value={plan.command} rows={7}
        className="w-full rounded-md border bg-background p-2 font-mono text-xs" />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void copyCommand()}>Copy command</Button>
        <Button type="button" disabled={busy} onClick={() => void checkBuild()}>{busy ? 'Checking…' : 'Check for compiled firmware'}</Button>
      </div>
    </div>}
    {status && <p role="status" className="text-sm">{status}</p>}
  </div>;
}
