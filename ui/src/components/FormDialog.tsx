import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { Button } from './ui/button';

export function FormDialog({ title, saving, initialFocus, restoreFocus, onClose, children }: {
  title: string;
  saving: boolean;
  initialFocus: RefObject<HTMLInputElement | null>;
  restoreFocus: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            initialFocus.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreFocus();
          }}
          className="dialog-panel z-50 max-w-md">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4 short:py-1.5">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Close dialog" disabled={saving}>
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
