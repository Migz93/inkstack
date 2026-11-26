import { CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';

export function useGenerationNotice() {
  const [message, setGenerationNotice] = useState('');

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setGenerationNotice(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [message]);

  return {
    setGenerationNotice,
    generationNotice: (
      <div role="status" className="pointer-events-none fixed right-4 bottom-4 left-4 z-30 flex justify-end sm:left-auto">
        {message && <div className="flex max-w-sm items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm font-medium shadow-lg">
          <CheckCircle2 size={18} className="shrink-0 text-success" aria-hidden />
          <span className="min-w-0 break-words">{message}</span>
        </div>}
      </div>
    ),
  };
}
