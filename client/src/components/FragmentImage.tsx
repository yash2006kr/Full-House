import { useEffect, useState } from 'react';
import { getStoredToken, prepareApiFetch } from '../lib/api';

const blobUrlCache = new Map<string, string>();

export function FragmentImage({
  opaqueId,
  authKind = 'team',
  className = '',
  alt = 'Poster fragment',
  style,
}: {
  opaqueId: string;
  authKind?: 'team' | 'staff';
  className?: string;
  alt?: string;
  style?: React.CSSProperties;
}) {
  const cacheKey = `${authKind}:${opaqueId}`;
  const [src, setSrc] = useState<string | null>(() => blobUrlCache.get(cacheKey) || null);

  useEffect(() => {
    let cancelled = false;
    if (blobUrlCache.has(cacheKey)) {
      setSrc(blobUrlCache.get(cacheKey)!);
      return;
    }

    const token = getStoredToken(authKind);
    if (!token) return;

    const reqInit = prepareApiFetch(`/api/fragments/${encodeURIComponent(opaqueId)}/image`, {
      authKind,
      tokenOverride: token,
    });
    fetch(reqInit.url, { headers: reqInit.headers })
      .then((res) => {
        if (!res.ok) throw new Error('Failed');
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, url);
        setSrc(url);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [cacheKey, opaqueId, authKind]);

  if (!src) {
    return (
      <div className={`bg-[#FFF4DF] flex items-center justify-center text-[11px] font-medium text-[#004B59] ${className}`}>
        Loading...
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} style={style} draggable={false} />;
}
