import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

export const PosterGridSkeleton: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-5">
    {Array.from({ length: count }).map((_, index) => (
      <div key={index} className="flex flex-col gap-3">
        <div className="aspect-[3/4] w-full rounded-2xl ani-shimmer border border-white/[0.07]" />
        <div className="h-4 w-4/5 rounded-md ani-shimmer" />
        <div className="h-3 w-3/5 rounded-md ani-shimmer" />
      </div>
    ))}
  </div>
);

export const ListRowSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="space-y-3">
    {Array.from({ length: count }).map((_, index) => (
      <div
        key={index}
        className="h-24 w-full rounded-2xl ani-shimmer border border-white/[0.07]"
      />
    ))}
  </div>
);

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  actionLabel,
  onAction,
}) => (
  <div className="ani-surface rounded-2xl px-6 py-14 text-center flex flex-col items-center justify-center">
    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#FF6B00]/22 via-[#EC4899]/18 to-[#8B5CF6]/22 border border-[#FF6B00]/35 flex items-center justify-center text-[#FF8533] mb-4 shadow-[0_0_24px_-6px_rgba(255,107,0,0.35)]">
      <Inbox className="w-5 h-5" />
    </div>
    <h3 className="text-lg font-bold text-[#F7F7FA]">{title}</h3>
    <p className="mt-1.5 text-sm text-[#B8B8C7] max-w-md">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 px-5 py-2.5 rounded-xl ani-btn-primary text-sm whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

interface ErrorStateProps {
  message: string;
  onRetry: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div className="rounded-2xl border border-[#EC4899]/35 bg-gradient-to-b from-[#26161F] to-[#191319] px-6 py-12 text-center flex flex-col items-center justify-center shadow-[0_14px_34px_-16px_rgba(0,0,0,0.75)]">
    <div className="w-12 h-12 rounded-2xl bg-[#EC4899]/18 border border-[#EC4899]/40 flex items-center justify-center text-pink-300 mb-4">
      <AlertTriangle className="w-5 h-5" />
    </div>
    <h3 className="text-lg font-bold text-[#F7F7FA]">Something went wrong</h3>
    <p className="mt-1.5 text-sm text-[#B8B8C7] max-w-md">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl ani-btn-primary text-sm whitespace-nowrap"
    >
      <RefreshCw className="w-4 h-4" />
      Retry
    </button>
  </div>
);
