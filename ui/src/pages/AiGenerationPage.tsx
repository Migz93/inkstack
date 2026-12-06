import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  imageQualities, openAIImageModels, type AiConnection,
} from '../../../src/types/aiImages';
import { api } from '../lib/api';
import { useConfirmation } from '../components/ConfirmDialog';
import { FormDialog } from '../components/FormDialog';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

const selectClass = 'block w-full rounded-md border bg-background p-2';

function ConnectionEditor({ connection, onSaved, onClose, restoreFocus }: {
  connection?: AiConnection;
  onSaved: (connection: AiConnection) => void;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const initialFocus = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(connection?.name ?? 'OpenAI');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(connection?.model ?? openAIImageModels[0]);
  const [quality, setQuality] = useState(connection?.quality ?? 'medium');
  const [limit, setLimit] = useState(String(connection?.monthlyLimit ?? 30));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(await api.saveAiConnection({ name, provider: 'openai', apiKey, model, quality, monthlyLimit: Number(limit) }, connection?.id));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the AI connection.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog title={connection ? 'Edit AI connection' : 'Add AI connection'} saving={saving} initialFocus={initialFocus}
      restoreFocus={restoreFocus} onClose={onClose}>
      <form onSubmit={save}>
        <fieldset disabled={saving} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ai-provider">Provider</Label>
            <select id="ai-provider" className={selectClass} defaultValue="openai"><option value="openai">OpenAI</option></select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-name">Connection name</Label>
            <Input id="ai-name" ref={initialFocus} value={name} onChange={event => setName(event.target.value)} required maxLength={100} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-api-key">Project API key</Label>
            <Input id="ai-api-key" type="password" value={apiKey} autoComplete="off" maxLength={1024} required={!connection}
              placeholder={connection ? 'Leave blank to keep saved key' : undefined} onChange={event => setApiKey(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-model">Model</Label>
            <select id="ai-model" className={selectClass} value={model}
              onChange={event => setModel(event.target.value as AiConnection['model'])}>
              {openAIImageModels.map(value => <option key={value}>{value}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-quality">Quality</Label>
            <select id="ai-quality" className={selectClass} value={quality}
              onChange={event => setQuality(event.target.value as AiConnection['quality'])}>
              {imageQualities.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-limit">Monthly request limit</Label>
            <Input id="ai-limit" type="number" min={0} max={10000} step={1} required value={limit}
              onChange={event => setLimit(event.target.value)} />
            <p className="text-xs text-muted-foreground">Shared by every source using this connection. Set 0 to pause new requests.</p>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">{saving ? 'Saving…' : 'Save connection'}</Button>
          </div>
        </fieldset>
      </form>
    </FormDialog>
  );
}

export function AiGenerationPage() {
  const [connections, setConnections] = useState<AiConnection[]>();
  const [editor, setEditor] = useState<{ trigger: HTMLElement; connection?: AiConnection }>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const { confirmationDialog, requestConfirmation } = useConfirmation();

  useEffect(() => {
    const controller = new AbortController();
    api.getAiConnections(controller.signal).then(setConnections, cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load AI connections.');
    });
    return () => controller.abort();
  }, [reload]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">AI Generation</h1>
        <Button ref={addButton} onClick={event => setEditor({ trigger: event.currentTarget })}>Add AI connection</Button>
      </header>
      {error && <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-destructive">{error}</p>
        <Button variant="outline" onClick={() => { setError(''); setReload(value => value + 1); }}>Try again</Button>
      </div>}
      {!connections && !error && <p role="status" className="text-muted-foreground">Loading connections…</p>}
      {connections?.length === 0 && <p className="text-muted-foreground">Add a connection to use AI Artwork or AI Photo Remix.</p>}
      {connections?.map(connection => (
        <Card key={connection.id}>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="min-w-0 break-words">
              <h2 className="font-semibold">{connection.name}</h2>
              <p className="text-sm text-muted-foreground">{connection.model} · {connection.quality}</p>
              <p className="text-sm text-muted-foreground">{connection.requestsThisMonth} of {connection.monthlyLimit} requests this month (UTC)</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={event => setEditor({ trigger: event.currentTarget, connection })}>Edit</Button>
              <Button variant="outline" onClick={event => {
                const trigger = event.currentTarget;
                requestConfirmation({
                  title: 'Remove AI connection?',
                  description: connection.name + ' will be removed from AI Generation.',
                  confirmLabel: 'Remove',
                  destructive: true,
                  restoreFocus: () => (trigger.isConnected ? trigger : addButton.current)?.focus(),
                  onConfirm: async () => {
                    await api.deleteAiConnection(connection.id);
                    setConnections(current => current?.filter(item => item.id !== connection.id));
                  },
                });
              }}>Remove</Button>
            </div>
          </CardContent>
        </Card>
      ))}
      {editor && <ConnectionEditor connection={editor.connection} onClose={() => setEditor(undefined)}
        restoreFocus={() => editor.trigger.focus()} onSaved={() => setReload(value => value + 1)} />}
      {confirmationDialog}
    </div>
  );
}
