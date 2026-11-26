import { Check, Copy, Image, RefreshCw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { api, type Screen, type ScreenPreview as Preview } from '../lib/api';
import { useConfirmation } from './ConfirmDialog';
import { ImagePreviewDialog } from './ImagePreviewDialog';
import { Button } from './ui/button';

function previewUrl(screen: Preview) {
  return `/api/screens/${screen.id}/preview.png?v=${encodeURIComponent(screen.previewUpdatedAt ?? '')}`;
}

export function ScreenPreview({ screen }: { screen?: Preview }) {
  const url = screen?.previewUpdatedAt ? previewUrl(screen) : undefined;
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <span className="grid aspect-[5/3] place-items-center overflow-hidden rounded-lg border bg-muted/60">
      {screen && url && failedUrl !== url ? (
        <img src={url} alt={`Latest generated image for ${screen.name}`}
          width={screen.width} height={screen.height} loading="lazy"
          className="h-full min-h-0 w-full min-w-0 object-contain"
          style={{ transform: screen.flipOutput && screen.flipPreview ? 'rotate(180deg)' : undefined }}
          onError={() => setFailedUrl(url)} />
      ) : (
        <span className="grid justify-items-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <Image size={22} aria-hidden="true" />
          {url ? 'Preview unavailable' : screen ? 'No image generated yet' : 'No screens configured'}
        </span>
      )}
    </span>
  );
}

type CopyStatus = 'idle' | 'copied' | 'selected' | 'failed';

function ImageLink({ path, replacing, onReplace }: {
  path: string;
  replacing: boolean;
  onReplace: (trigger: HTMLButtonElement) => void;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [feedback, setFeedback] = useState<{ path: string; status: CopyStatus }>();
  const status = feedback?.path === path ? feedback.status : 'idle';
  const setStatus = (status: CopyStatus) => setFeedback({ path, status });
  const url = window.location.origin + path;

  async function copy() {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setStatus('copied');
        return;
      }
    } catch {
      // The selection-based fallback also supports local HTTP installs.
    }

    const link = linkRef.current;
    const selection = window.getSelection();
    if (!link || !selection) {
      setStatus('failed');
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(link);
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      if (document.execCommand('copy')) {
        selection.removeAllRanges();
        setStatus('copied');
        return;
      }
    } catch {
      // Leave the link selected so the browser's Copy command can be used.
    }
    setStatus('selected');
  }

  return (
    <div className="min-w-0">
      <p className="text-sm font-semibold">Image link</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <a ref={linkRef} className="min-w-0 break-all text-sm underline underline-offset-4"
          target="_blank" rel="noreferrer" href={path}>{url}</a>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={replacing} onClick={copy}>
            {status === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            {status === 'copied' ? 'Copied' : 'Copy'}
          </Button>
          <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={replacing} aria-haspopup="dialog" onClick={event => onReplace(event.currentTarget)}>
            <RefreshCw size={14} aria-hidden className={replacing ? 'animate-spin' : undefined} />
            {replacing ? 'Replacing…' : 'Replace image link'}
          </Button>
        </div>
      </div>
      <p role="status" className={status === 'copied' || status === 'idle' ? 'sr-only' : 'mt-1 text-sm text-muted-foreground'}>
        {status === 'copied' && 'Image link copied.'}
        {status === 'selected' && 'Link selected. Use your browser’s Copy command.'}
        {status === 'failed' && 'Could not copy the link.'}
      </p>
    </div>
  );
}

export function ScreenImagePreview({ screen, onLinkChanged }: {
  screen: Screen;
  onLinkChanged: (screenId: string, token: string) => void;
}) {
  const { requestConfirmation, confirmationDialog } = useConfirmation();
  const [replacing, setReplacing] = useState(false);
  const [linkError, setLinkError] = useState('');
  const publicUrl = `/images/${screen.publicToken}.png`;

  async function replaceLink() {
    setReplacing(true);
    setLinkError('');
    try {
      const { publicToken } = await api.regenerateToken(screen.id);
      onLinkChanged(screen.id, publicToken);
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : 'Could not replace the link.');
    } finally {
      setReplacing(false);
    }
  }

  return (
    <>
      <ScreenPreviewPopup screen={screen}
        footer={
          <div className="space-y-2">
            <ImageLink path={publicUrl} replacing={replacing} onReplace={trigger => requestConfirmation({
              title: 'Replace image link',
              description: 'The current link will stop working.',
              confirmLabel: 'Replace link',
              onConfirm: replaceLink,
              restoreFocus: () => trigger.focus(),
            })} />
            {linkError && <p role="alert" className="text-sm text-destructive">{linkError}</p>}
          </div>
        } />
      {confirmationDialog}
    </>
  );
}

export function ScreenPreviewPopup({ screen, footer }: { screen: Preview; footer?: ReactNode }) {
  return (
    <ImagePreviewDialog name={screen.name} src={screen.previewUpdatedAt ? previewUrl(screen) : undefined}
      imageAlt={`Latest generated PNG for ${screen.name}`} rotated={screen.flipOutput && screen.flipPreview}
      imageWidth={screen.previewUpdatedAt ? screen.width : 420}
      trigger={<button type="button" className="block w-full rounded-lg hover:opacity-90" aria-label={`Preview ${screen.name}`}>
        <ScreenPreview screen={screen} />
      </button>}
      footer={footer} />
  );
}
