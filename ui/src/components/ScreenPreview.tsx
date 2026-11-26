import { Image } from 'lucide-react';
import { useState } from 'react';
import type { ScreenPreview as Preview } from '../lib/api';

export function previewUrl(screen: Preview) {
  return `/api/screens/${screen.id}/preview.png?v=${encodeURIComponent(screen.previewUpdatedAt ?? '')}`;
}

export function ScreenPreview({ screen }: { screen?: Preview }) {
  const url = screen?.previewUpdatedAt ? previewUrl(screen) : undefined;
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <div className="grid aspect-[5/3] place-items-center overflow-hidden rounded-lg border bg-muted/60">
      {screen && url && failedUrl !== url ? (
        <img src={url} alt={`Latest generated image for ${screen.name}`}
          width={screen.width} height={screen.height} loading="lazy"
          className="h-full min-h-0 w-full min-w-0 object-contain"
          style={{ transform: screen.flipOutput && screen.flipPreview ? 'rotate(180deg)' : undefined }}
          onError={() => setFailedUrl(url)} />
      ) : (
        <div className="grid justify-items-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <Image size={22} aria-hidden="true" />
          {url ? 'Preview unavailable' : screen ? 'No image generated yet' : 'No screens configured'}
        </div>
      )}
    </div>
  );
}

export function latestGeneratedFirst(a: Preview, b: Preview) {
  return (b.previewUpdatedAt ?? '').localeCompare(a.previewUpdatedAt ?? '');
}
