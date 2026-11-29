import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { Button } from './ui/button';

export function ImagePreviewDialog({ name, src, imageAlt, description, rotated, allowPreviewRotation, imageWidth, trigger, footer }: {
  name: string;
  src?: string;
  imageAlt: string;
  description?: ReactElement;
  rotated?: boolean;
  allowPreviewRotation?: boolean;
  imageWidth?: number;
  trigger: ReactElement;
  footer?: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const [previewRotated, setPreviewRotated] = useState(false);
  const maxWidth = imageWidth ? Math.min(1024, Math.max(384, imageWidth + 26)) : undefined;

  return (
    <Dialog.Root onOpenChange={open => {
      if (open) {
        setFailedSrc(undefined);
        setPreviewRotated(false);
      }
    }}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content
          {...(!description && { 'aria-describedby': undefined })}
          style={maxWidth ? { maxWidth } : undefined}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <Dialog.Title className="break-words text-lg font-semibold">Preview: {name}</Dialog.Title>
              {description && <Dialog.Description asChild>{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Close preview">
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-auto bg-muted/40 p-3">
            {!src ? (
              <p className="p-4 text-center text-sm text-muted-foreground">No image generated yet.</p>
            ) : failedSrc === src ? (
              <p role="alert" className="p-4 text-center text-sm text-destructive">This PNG preview could not be loaded.</p>
            ) : (
              <img src={src} alt={imageAlt} onError={() => setFailedSrc(src)}
                className={`mx-auto block max-h-[75dvh] max-w-full rounded-lg object-contain ${rotated || previewRotated ? 'rotate-180' : ''}`} />
            )}
          </div>
          {(footer || allowPreviewRotation) && <div className="shrink-0 border-t px-4 py-3">
            {footer}
            {allowPreviewRotation && (
              <Button size="sm" variant="outline" className={footer ? 'mt-2 block' : undefined} aria-pressed={previewRotated}
                onClick={() => setPreviewRotated(value => !value)}>
                Rotate preview 180°
              </Button>
            )}
          </div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
