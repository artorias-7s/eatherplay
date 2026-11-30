import React, { useEffect, useState } from 'react';
import { isElectronRuntime } from '../utils/platformBridge';

export function sanitizeMediaUrl(
  raw: string | null | undefined,
  allowElectronMedia = typeof window !== 'undefined' ? isElectronRuntime() : true,
): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (
    lower === 'null' ||
    lower === 'undefined' ||
    lower === 'nan' ||
    lower === '[object object]' ||
    lower === 'about:blank'
  ) {
    return '';
  }
  if (lower.startsWith('media://') && !allowElectronMedia) {
    return '';
  }
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:image/') ||
    lower.startsWith('data:video/') ||
    lower.startsWith('blob:') ||
    lower.startsWith('media://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./')
  ) {
    return trimmed;
  }
  return '';
}

export function isVideoMediaUrl(url: string, explicitIsVideo?: boolean): boolean {
  if (!url) return false;
  if (explicitIsVideo) return true;
  const lower = url.toLowerCase();
  if (lower.startsWith('data:video/')) return true;
  const cleanPath = lower.split(/[?#]/)[0];
  return (
    cleanPath.endsWith('.mp4') ||
    cleanPath.endsWith('.webm') ||
    cleanPath.endsWith('.mov') ||
    cleanPath.endsWith('.m4v')
  );
}

interface AvatarMediaProps {
  src?: string | null;
  isVideo?: boolean;
  alt: string;
  fallbackText?: string;
  accentColor?: string;
  paused?: boolean;
  controls?: boolean;
  className?: string;
  fallbackClassName?: string;
  videoRef?: React.Ref<HTMLVideoElement>;
  fallbackNode?: React.ReactNode;
}

export const AvatarMedia: React.FC<AvatarMediaProps> = ({
  src,
  isVideo,
  alt,
  fallbackText,
  accentColor = '#3B82F6',
  paused = false,
  controls = false,
  className = 'w-full h-full object-cover',
  fallbackClassName = 'w-full h-full flex items-center justify-center font-bold text-white',
  videoRef,
  fallbackNode,
}) => {
  const safeUrl = sanitizeMediaUrl(src);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    setFailedUrl(null);
  }, [safeUrl]);

  const initial = (fallbackText || alt || 'A').trim().slice(0, 1).toUpperCase() || 'A';

  if (!safeUrl || failedUrl === safeUrl) {
    if (fallbackNode) {
      return <>{fallbackNode}</>;
    }
    return (
      <span
        className={fallbackClassName}
        style={{ backgroundColor: `${accentColor || '#3B82F6'}44` }}
        aria-label={alt}
      >
        {initial}
      </span>
    );
  }

  if (isVideoMediaUrl(safeUrl, isVideo)) {
    return (
      <video
        ref={videoRef}
        src={safeUrl}
        autoPlay={!paused}
        loop
        muted
        playsInline
        controls={controls}
        onError={() => setFailedUrl(safeUrl)}
        className={className}
      />
    );
  }

  return (
    <img
      src={safeUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(safeUrl)}
      className={className}
    />
  );
};
