import * as Dialog from '@radix-ui/react-dialog';
import { Plus, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { api, type Screen, type TemplatePlugin } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const defaults = { name: '', width: '800', height: '480', templateId: '' };

export function AddScreenDialog({ deviceId, templates, disabled, onCreated }: {
  deviceId: string;
  templates: TemplatePlugin[];
  disabled: boolean;
  onCreated: (screen: Screen) => void;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  const created = useRef<Screen | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(defaults);
  const [error, setError] = useState('');

  function changeOpen(next: boolean) {
    if (!next && saving) return;
    if (next) {
      setDraft(defaults);
      setError('');
    }
    setOpen(next);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.name.trim() || !draft.templateId) return;
    setSaving(true);
    setError('');
    try {
      created.current = await api.createScreen(deviceId, {
        ...draft, name: draft.name.trim(), width: Number(draft.width), height: Number(draft.height),
      });
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not create the screen.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" className="gap-2" disabled={disabled}><Plus size={16} aria-hidden /> Add screen</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            nameInput.current?.focus();
          }}
          onCloseAutoFocus={event => {
            const screen = created.current;
            if (!screen) return;
            event.preventDefault();
            created.current = undefined;
            onCreated(screen);
          }}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">Add screen</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Close add screen" disabled={saving}>
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <form onSubmit={create} className="flex min-h-0 flex-col">
            <div className="min-h-0 overflow-y-auto px-5 py-5">
              <fieldset disabled={saving} className="grid min-w-0 grid-cols-2 gap-4">
                <div className="col-span-2 min-w-0 space-y-2 sm:col-span-1">
                  <Label htmlFor="screen-name">Screen name</Label>
                  <Input id="screen-name" ref={nameInput} required value={draft.name}
                    onChange={event => setDraft({ ...draft, name: event.target.value })} />
                </div>
                <div className="col-span-2 min-w-0 space-y-2 sm:col-span-1">
                  <Label htmlFor="screen-template-new">Template</Label>
                  <select id="screen-template-new" required value={draft.templateId}
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    onChange={event => setDraft({ ...draft, templateId: event.target.value })}>
                    <option value="">Choose a template</option>
                    {templates.filter(template => template.enabled).map(template => (
                      <option key={template.id} value={template.id}>{template.name}</option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="screen-width">Width (px)</Label>
                  <Input id="screen-width" type="number" min={1} required value={draft.width}
                    onChange={event => setDraft({ ...draft, width: event.target.value })} />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="screen-height">Height (px)</Label>
                  <Input id="screen-height" type="number" min={1} required value={draft.height}
                    onChange={event => setDraft({ ...draft, height: event.target.value })} />
                </div>
              </fieldset>
              {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3">
              <Dialog.Close asChild>
                <Button type="button" variant="outline" disabled={saving}>Cancel</Button>
              </Dialog.Close>
              <Button type="submit" disabled={saving || !draft.name.trim() || !draft.templateId}>
                {saving ? 'Creating…' : 'Create screen'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
