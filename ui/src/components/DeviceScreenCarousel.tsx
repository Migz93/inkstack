import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ScreenPreview } from '../lib/api';
import { ScreenPreviewPopup } from './ScreenPreview';
import { Button } from './ui/button';

export function DeviceScreenCarousel({ screens }: { screens: ScreenPreview[] }) {
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });

  function updateEdges() {
    const list = track.current;
    if (!list) return;
    setEdges({ previous: list.scrollLeft > 1, next: list.scrollLeft + list.clientWidth < list.scrollWidth - 1 });
  }

  useEffect(() => {
    const list = track.current;
    if (!list) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(list);
    return () => observer.disconnect();
  }, [screens.length]);

  function scroll(direction: -1 | 1) {
    const list = track.current;
    const first = list?.children[0] as HTMLElement | undefined;
    const second = list?.children[1] as HTMLElement | undefined;
    if (first && second) list?.scrollBy({ left: direction * (second.offsetLeft - first.offsetLeft) });
  }

  if (screens.length === 0) return <p className="text-sm text-muted-foreground">No screens configured.</p>;

  const width = screens.length === 1 ? 'basis-full max-w-lg'
    : screens.length === 2 ? 'basis-[84%] @lg:basis-[calc(50%_-_0.375rem)]'
    : 'basis-[84%] @lg:basis-[43%]';

  return (
    <div className="@container min-w-0 space-y-2">
      <ul ref={track} aria-label="Screen previews" tabIndex={edges.previous || edges.next ? 0 : undefined} onScroll={updateEdges}
        className="relative flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain p-1 focus-visible:outline-2 focus-visible:outline-ring motion-safe:scroll-smooth [scroll-padding-inline:0.25rem] [scrollbar-width:thin]">
        {screens.map(screen => (
          <li key={screen.id} className={`min-w-0 shrink-0 snap-start space-y-2 ${width}`}>
            <ScreenPreviewPopup screen={screen} />
            <div className="space-y-0.5 px-1">
              <h3 className="break-words text-sm font-semibold">{screen.name}</h3>
              {screen.previewUpdatedAt && (
                <time className="block text-xs text-muted-foreground" dateTime={screen.previewUpdatedAt}>
                  {new Date(screen.previewUpdatedAt).toLocaleString()}
                </time>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className={`justify-end gap-2 pr-1 ${edges.previous || edges.next ? 'flex' : 'hidden focus-within:flex'}`}>
        <Button type="button" variant="outline" size="icon" className="size-8 aria-disabled:opacity-50" aria-label="Previous screens"
          aria-disabled={!edges.previous} onClick={() => { if (edges.previous) scroll(-1); }}><ChevronLeft size={16} aria-hidden /></Button>
        <Button type="button" variant="outline" size="icon" className="size-8 aria-disabled:opacity-50" aria-label="Next screens"
          aria-disabled={!edges.next} onClick={() => { if (edges.next) scroll(1); }}><ChevronRight size={16} aria-hidden /></Button>
      </div>
    </div>
  );
}
