import { Image } from 'lucide-react';
import { useState } from 'react';
import { api, type Screen, type ScreenPreview as Preview } from '../lib/api';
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

export function ScreenImagePreview({ screen, onLinkChanged }: {
  screen: Screen;
  onLinkChanged: (screenId: string, token: string) => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const [linkError, setLinkError] = useState('');
  const publicUrl = `/images/${screen.publicToken}.png`;

  async function replaceLink() {
    if (!window.confirm('Replace this link? The current link will stop working.')) return;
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
    <ImagePreviewDialog name={screen.name} src={screen.previewUpdatedAt ? previewUrl(screen) : undefined}
      imageAlt={`Latest generated PNG for ${screen.name}`} rotated={screen.flipOutput && screen.flipPreview}
      trigger={<button type="button" className="block w-full rounded-lg hover:opacity-90" aria-label={`Preview ${screen.name}`}>
        <ScreenPreview screen={screen} />
      </button>}
      footer={
        <div className="space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Image link</p>
              <a className="break-all text-sm underline underline-offset-4" target="_blank" rel="noreferrer" href={publicUrl}>
                {window.location.origin + publicUrl}
              </a>
              <p className="mt-1 text-xs text-muted-foreground">Anyone with this link can open the latest generated PNG.</p>
            </div>
            <Button type="button" size="sm" variant="outline" disabled={replacing} onClick={replaceLink}>
              {replacing ? 'Replacing…' : 'Replace image link'}
            </Button>
          </div>
          {linkError && <p role="alert" className="text-sm text-destructive">{linkError}</p>}
        </div>
      } />
  );
}

export function latestGeneratedFirst(a: Preview, b: Preview) {
  return (b.previewUpdatedAt ?? '').localeCompare(a.previewUpdatedAt ?? '');
}
