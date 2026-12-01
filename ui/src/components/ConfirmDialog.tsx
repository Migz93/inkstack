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
          className="dialog-panel z-[70] max-w-md">
          <AlertDialog.Title className="shrink-0 break-words border-b px-5 py-4 text-lg short:py-2 font-semibold">{title}</AlertDialog.Title>
          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-5">
            <AlertDialog.Description className="break-words text-sm text-muted-foreground">{description}</AlertDialog.Description>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3 short:py-1.5">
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
