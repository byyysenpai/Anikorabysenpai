import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'violet' | 'ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

interface AniButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const BUTTON_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-xs rounded-xl gap-1.5',
  md: 'h-10 px-4.5 text-sm rounded-xl gap-2',
  lg: 'h-11 px-5.5 text-sm rounded-xl gap-2',
};

const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'ani-btn-primary',
  secondary: 'ani-btn-secondary font-semibold',
  violet:
    'bg-gradient-to-r from-[#8B5CF6] to-[#EC4899] hover:brightness-110 active:scale-[0.98] text-white font-bold border border-white/15 shadow-[0_8px_24px_-8px_rgba(139,92,246,0.45)] transition-all',
  ghost:
    'bg-transparent hover:bg-white/[0.06] active:scale-[0.98] text-[#B8B8C7] hover:text-white font-semibold transition-all',
};

export const AniButton: React.FC<AniButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none ${BUTTON_SIZE_CLASSES[size]} ${BUTTON_VARIANT_CLASSES[variant]} ${className}`}
    {...props}
  />
);

type HeadingAccent = 'orange' | 'violet' | 'cyan' | 'pink' | 'yellow';

const HEADING_ACCENT_BAR: Record<HeadingAccent, string> = {
  orange: 'from-[#FF6B00] to-[#FACC15]',
  violet: 'from-[#8B5CF6] to-[#EC4899]',
  cyan: 'from-[#22D3EE] to-[#8B5CF6]',
  pink: 'from-[#EC4899] to-[#FF6B00]',
  yellow: 'from-[#FACC15] to-[#FF6B00]',
};

interface AniSectionHeadingProps {
  title: string;
  subtitle?: string;
  accent?: HeadingAccent;
  rightSlot?: React.ReactNode;
}

export const AniSectionHeading: React.FC<AniSectionHeadingProps> = ({
  title,
  subtitle,
  accent = 'orange',
  rightSlot,
}) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
    <div className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className={`mt-1 w-1.5 h-7 rounded-full bg-gradient-to-b shrink-0 ${HEADING_ACCENT_BAR[accent]}`}
      />
      <div>
        <h2 className="font-display text-2xl font-extrabold tracking-tight text-[#F7F7FA]">
          {title}
        </h2>
        {subtitle && <p className="text-sm text-[#B8B8C7] mt-0.5">{subtitle}</p>}
      </div>
    </div>
    {rightSlot && <div className="shrink-0">{rightSlot}</div>}
  </div>
);
