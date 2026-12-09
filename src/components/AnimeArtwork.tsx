import React, { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { AVATAR_PRESETS } from '../data/initialCommunityData';
import { fetchProfileMediaDataUrl } from '../services/socialService';
import { INLINE_PROFILE_AVATAR_TOKEN } from '../types/social';

interface AnimeArtworkProps {
  src?: string | null;
  alt: string;
  title: string;
  subtitle?: string;
  accentHex?: string | null;
  className?: string;
  imageClassName?: string;
  focalPosition?: string;
  eager?: boolean;
}

/**
 * Resilient media artwork renderer for real AniList covers, banners, and character portraits.
 * Includes referrerPolicy="no-referrer", smooth fade-in, and a polished non-broken fallback
 * if a remote image is unavailable.
 */
export const AnimeArtwork: React.FC<AnimeArtworkProps> = ({
  src,
  alt,
  title,
  subtitle,
  accentHex,
  className = '',
  imageClassName = '',
  focalPosition = 'object-center',
  eager = false,
}) => {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const safeAccent = accentHex && /^#[0-9a-fA-F]{3,8}$/.test(accentHex) ? accentHex : '#FF6B00';

  if (src && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#1A1A22] ${className}`}>
        {!loaded && <div aria-hidden="true" className="absolute inset-0 ani-shimmer" />}
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading={eager ? 'eager' : 'lazy'}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover ${focalPosition} transition-opacity duration-300 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${imageClassName}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden select-none flex flex-col items-center justify-center p-4 text-center ${className}`}
      style={{
        background: `radial-gradient(circle at 30% 20%, ${safeAccent}38 0%, #1A1A22 58%, #121216 100%)`,
      }}
      role="img"
      aria-label={alt}
    >
      <div className="w-10 h-10 rounded-xl bg-white/[0.07] border border-white/15 flex items-center justify-center text-[#B8B8C7] mb-2">
        <Film className="w-5 h-5" />
      </div>
      <span className="font-display text-xs font-bold text-[#F7F7FA] leading-snug line-clamp-2">
        {title}
      </span>
      {subtitle && (
        <span className="text-[11px] text-slate-400 mt-0.5 truncate max-w-full">{subtitle}</span>
      )}
    </div>
  );
};

interface UserAvatarProps {
  avatarId: string;
  username: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  photoURL?: string | null;
  uid?: string;
  avatarVersion?: string | number;
  className?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  avatarId,
  username,
  size = 'md',
  photoURL,
  uid,
  avatarVersion,
  className = '',
}) => {
  const preset = AVATAR_PRESETS.find((p) => p.id === avatarId) ?? AVATAR_PRESETS[0];
  const initials = (username || 'AN').slice(0, 2).toUpperCase();
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setImgFailed(false);

    if (!photoURL) {
      setResolvedUrl(null);
      return;
    }

    if (photoURL === INLINE_PROFILE_AVATAR_TOKEN) {
      if (!uid) {
        setResolvedUrl(null);
        return;
      }
      void fetchProfileMediaDataUrl(uid, 'avatar', avatarVersion).then((url) => {
        if (active) setResolvedUrl(url);
      });
      return () => {
        active = false;
      };
    }

    setResolvedUrl(photoURL);
    return () => {
      active = false;
    };
  }, [photoURL, uid, avatarVersion]);

  const sizeClass =
    size === 'sm'
      ? 'w-8 h-8 text-xs rounded-xl'
      : size === 'xl'
        ? 'w-24 h-24 sm:w-28 sm:h-28 text-3xl rounded-2xl'
        : size === 'lg'
          ? 'w-20 h-20 text-2xl rounded-2xl'
          : 'w-10 h-10 text-sm rounded-xl';

  if (resolvedUrl && !imgFailed) {
    return (
      <div
        className={`${sizeClass} shrink-0 relative overflow-hidden border border-white/20 bg-[#1A1A22] select-none ${className}`}
      >
        <img
          src={resolvedUrl}
          alt={`${username} profile picture`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} shrink-0 relative overflow-hidden flex items-center justify-center font-display font-bold text-white border border-white/20 select-none ${className}`}
      style={{
        background: `linear-gradient(135deg, ${preset.accent} 0%, ${preset.secondary} 100%)`,
      }}
      aria-label={`${username} avatar`}
    >
      <svg
        viewBox="0 0 64 64"
        className="absolute inset-0 w-full h-full opacity-35"
        aria-hidden="true"
      >
        <circle cx="52" cy="12" r="20" fill="#ffffff" fillOpacity="0.22" />
        <polygon points="0,64 38,34 64,64" fill="#000000" fillOpacity="0.35" />
      </svg>
      <span className="relative z-10 tracking-tight">{initials}</span>
    </div>
  );
};
