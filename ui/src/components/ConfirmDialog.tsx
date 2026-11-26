import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useState } from 'react';
import { Button } from './ui/button';

export type Confirmation = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
  restoreFocus: () => void;
};

function ConfirmDialog({ title, description, confirmLabel, destructive, onConfirm, restoreFocus, onClose }: Confirmation & {
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not complete the action.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[60] bg-slate-950/40" />
        <AlertDialog.Content
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreFocus();
          }}
          className="fixed left-1/2 top-1/2 z-[70] flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <AlertDialog.Title className="shrink-0 break-words border-b px-5 py-4 text-lg font-semibold">{title}</AlertDialog.Title>
          <div className="min-h-0 space-y-3 overflow-y-auto p-5">
            <AlertDialog.Description className="break-words text-sm text-muted-foreground">{description}</AlertDialog.Description>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline" disabled={busy}>Cancel</Button>
            </AlertDialog.Cancel>
            <Button type="button" variant={destructive ? 'destructive' : 'default'} disabled={busy} onClick={confirm}>
              {busy ? 'Working…' : confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function useConfirmation() {
  const [confirmation, requestConfirmation] = useState<Confirmation>();
  return {
    requestConfirmation,
    confirmationDialog: confirmation && <ConfirmDialog {...confirmation} onClose={() => requestConfirmation(undefined)} />,
  };
}
