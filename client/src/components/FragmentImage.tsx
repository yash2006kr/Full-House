import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { callPosterImage } from '../lib/firebase';

const dataUrlCache = new Map<string, string>();

export function clearPosterFragmentCache() {
  dataUrlCache.clear();
}

export function FragmentImage({
  version,
  tileId,
  runId,
  teamId,
  className = '',
  alt = 'Poster fragment',
  style,
}: {
  version: string | null | undefined;
  tileId: string;
  runId?: string;
  teamId?: string;
  className?: string;
  alt?: string;
  style?: React.CSSProperties;
}) {
  const cacheKey = version ? `${version}:${tileId}` : '';
  const [src, setSrc] = useState<string | null>(() => (cacheKey ? dataUrlCache.get(cacheKey) || null : null));
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!version || !tileId) {
      setSrc(null);
      return;
    }
    const cached = dataUrlCache.get(cacheKey);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setFailed(false);
    setSrc(null);

    callPosterImage({ version, tile: tileId, runId, team: teamId })
      .then((res) => {
        if (cancelled) return;
        if (!res.image) throw new Error('Empty image payload');
        const url = `data:image/png;base64,${res.image}`;
        dataUrlCache.set(cacheKey, url);
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, version, tileId, runId, teamId, retryTick]);

  if (failed) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setRetryTick((t) => t + 1);
        }}
        className={`bg-[#FEECEC] text-[#B4232C] flex flex-col items-center justify-center gap-1 p-1 text-[10px] font-bold cursor-pointer ${className}`}
        title="Tap to reload poster tile"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>Retry</span>
      </button>
    );
  }

  if (!src) {
    return (
      <div
        className={`bg-[#FFF4DF] flex items-center justify-center text-[10px] font-semibold text-[#004B59] ${className}`}
      >
        Loading...
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} style={style} draggable={false} />;
}
