import React, { useEffect, useState } from 'react';
import { fetchConversationAssetDataUrl } from '../../services/chatService';
import { INLINE_GROUP_ICON_TOKEN } from '../../types/chat';

interface GroupAvatarProps {
  conversationId: string;
  title: string;
  avatarColor?: string;
  iconUrl?: string;
  versionKey?: string | number;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<GroupAvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs rounded-xl',
  md: 'w-10 h-10 text-sm rounded-xl',
  lg: 'w-12 h-12 text-base rounded-2xl',
  xl: 'w-24 h-24 text-2xl rounded-3xl',
};

function getInitials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'AN';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export const GroupAvatar: React.FC<GroupAvatarProps> = ({
  conversationId,
  title,
  avatarColor = '#FF6B00',
  iconUrl,
  versionKey,
  size = 'md',
  className = '',
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setImgFailed(false);

    if (!iconUrl) {
      setResolvedSrc(null);
      return;
    }

    if (iconUrl === INLINE_GROUP_ICON_TOKEN) {
      void fetchConversationAssetDataUrl(conversationId, 'groupIcon', versionKey).then((dataUrl) => {
        if (active) setResolvedSrc(dataUrl);
      });
    } else {
      setResolvedSrc(iconUrl);
    }

    return () => {
      active = false;
    };
  }, [conversationId, iconUrl, versionKey]);

  const sizeCls = SIZE_CLASSES[size];

  if (resolvedSrc && !imgFailed) {
    return (
      <div
        className={`${sizeCls} overflow-hidden shrink-0 border border-white/15 bg-[#1B1B25] shadow-inner ${className}`}
      >
        <img
          src={resolvedSrc}
          alt={title}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeCls} flex items-center justify-center shrink-0 text-white font-display font-extrabold tracking-tight shadow-inner border border-white/15 select-none ${className}`}
      style={{
        background: `linear-gradient(135deg, ${avatarColor}, #1B1B28 92%)`,
      }}
    >
      {getInitials(title)}
    </div>
  );
};

interface ChatMediaImageProps {
  conversationId: string;
  url: string;
  assetId?: string;
  alt: string;
  className?: string;
  onClick?: () => void;
}

export const ChatMediaImage: React.FC<ChatMediaImageProps> = ({
  conversationId,
  url,
  assetId,
  alt,
  className = '',
  onClick,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (url.startsWith('inline:') && assetId) {
      void fetchConversationAssetDataUrl(conversationId, assetId, assetId).then((dataUrl) => {
        if (active) setResolvedSrc(dataUrl);
      });
    } else {
      setResolvedSrc(url);
    }
    return () => {
      active = false;
    };
  }, [conversationId, url, assetId]);

  if (!resolvedSrc) {
    return (
      <div
        className={`bg-white/[0.06] animate-pulse rounded-xl flex items-center justify-center text-[11px] text-[#848499] ${className}`}
      >
        Loading image...
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      onClick={onClick}
      className={`object-cover cursor-pointer ${className}`}
    />
  );
};
