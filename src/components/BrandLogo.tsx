import React from 'react';

export const BRAND_NAME = 'ANIKORA';
export const BRAND_TAGLINE = 'YOUR ANIME. YOUR WORLD.';

interface BrandLogoProps {
  /** Optional future custom ANIKORA mascot/icon image URL — drop in here without touching layout. */
  mascotSrc?: string;
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
  className?: string;
}

const WORDMARK_SIZE: Record<NonNullable<BrandLogoProps['size']>, string> = {
  sm: 'text-sm',
  md: 'text-xl sm:text-[22px]',
  lg: 'text-2xl sm:text-3xl',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({
  mascotSrc,
  size = 'md',
  showTagline = false,
  className = '',
}) => {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      {mascotSrc && (
        <img
          src={mascotSrc}
          alt={`${BRAND_NAME} logo`}
          className={size === 'sm' ? 'w-5 h-5 object-contain' : 'w-8 h-8 object-contain'}
        />
      )}
      <span className="inline-flex flex-col leading-none text-left">
        <span
          className={`font-display font-extrabold tracking-tight ani-brand-wordmark ${WORDMARK_SIZE[size]}`}
        >
          {BRAND_NAME}
        </span>
        {showTagline && (
          <span className="text-[10px] font-bold tracking-[0.18em] text-[#9C9CB0] uppercase mt-1">
            {BRAND_TAGLINE}
          </span>
        )}
      </span>
    </span>
  );
};
