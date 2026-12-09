import React, { useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Copy,
  Database,
  RefreshCw,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import type { SenpaiMessage } from '../../types/senpai';

const TOOL_LABELS: Record<string, { label: string; icon: 'anime' | 'arena' }> = {
  query_anikora_watch_catalogue: { label: 'ANIKORA WATCH', icon: 'anime' },
  get_senpai_admin_catalogue_report: { label: 'SENPAI Manager', icon: 'arena' },
  search_anilist_anime: { label: 'AniList Search', icon: 'anime' },
  get_anilist_anime_details: { label: 'AniList Details', icon: 'anime' },
  get_verified_arena_results: { label: 'Verified Arena', icon: 'arena' },
  get_verified_community_highlights: { label: 'Communities', icon: 'arena' },
};

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokens = text.split(
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g
  );
  return tokens.map((token, idx) => {
    if (!token) return null;
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-black/40 border border-white/10 font-mono text-[12px] text-[#22D3EE]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-bold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return (
        <em key={idx} className="italic text-[#E4E4EE]">
          {token.slice(1, -1)}
        </em>
      );
    }
    const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch && isSafeExternalUrl(linkMatch[2])) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#22D3EE] underline decoration-[#22D3EE]/50 hover:text-cyan-200"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-2.5 rounded-xl overflow-hidden border border-white/12 bg-[#0D0D12]">
      <div className="px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.08] flex items-center justify-between text-[11px] font-mono text-[#9C9CB0]">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[#B8B8C7] hover:text-white transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono text-[#E8E8F0] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
};

const SafeMarkdownContent: React.FC<{ content: string }> = ({ content }) => {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[14.5px] leading-relaxed text-[#EBEBF5] break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1).trimEnd() : inner.trim();
          return <CodeBlock key={sIdx} language={lang} code={code} />;
        }

        const lines = seg.split('\n');
        const blocks: React.ReactNode[] = [];
        let listItems: string[] = [];
        let listType: 'ul' | 'ol' | null = null;

        const flushList = (keySuffix: number) => {
          if (listItems.length === 0) return;
          if (listType === 'ol') {
            blocks.push(
              <ol
                key={`ol-${sIdx}-${keySuffix}`}
                className="list-decimal pl-5 space-y-1 text-[#E4E4F0]"
              >
                {listItems.map((item, idx) => (
                  <li key={idx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ol>
            );
          } else {
            blocks.push(
              <ul
                key={`ul-${sIdx}-${keySuffix}`}
                className="list-disc pl-5 space-y-1 text-[#E4E4F0]"
              >
                {listItems.map((item, idx) => (
                  <li key={idx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ul>
            );
          }
          listItems = [];
          listType = null;
        };

        lines.forEach((rawLine, lIdx) => {
          const trimmed = rawLine.trim();
          if (!trimmed) {
            flushList(lIdx);
            return;
          }

          const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
          if (headingMatch) {
            flushList(lIdx);
            const level = headingMatch[1].length;
            blocks.push(
              <div
                key={`h-${sIdx}-${lIdx}`}
                className={`font-display font-extrabold text-white pt-1 ${
                  level === 1 ? 'text-base' : level === 2 ? 'text-[15px]' : 'text-sm text-[#FF8533]'
                }`}
              >
                {renderInlineMarkdown(headingMatch[2])}
              </div>
            );
            return;
          }

          const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
          if (ulMatch) {
            if (listType === 'ol') flushList(lIdx);
            listType = 'ul';
            listItems.push(ulMatch[1]);
            return;
          }

          const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
          if (olMatch) {
            if (listType === 'ul') flushList(lIdx);
            listType = 'ol';
            listItems.push(olMatch[1]);
            return;
          }

          flushList(lIdx);
          blocks.push(
            <p key={`p-${sIdx}-${lIdx}`} className="whitespace-pre-wrap">
              {renderInlineMarkdown(rawLine)}
            </p>
          );
        });

        flushList(lines.length);
        return <React.Fragment key={sIdx}>{blocks}</React.Fragment>;
      })}
    </div>
  );
};

interface SenpaiMessageBubbleProps {
  message: SenpaiMessage;
  isLatestAssistant: boolean;
  isGenerating: boolean;
  memoryEnabled: boolean;
  onRegenerate?: () => void;
  onRetry?: () => void;
  onApproveMemory?: (text: string) => Promise<void>;
  onDismissMemory?: (messageId: string) => void;
}

export const SenpaiMessageBubble: React.FC<SenpaiMessageBubbleProps> = ({
  message,
  isLatestAssistant,
  isGenerating,
  memoryEnabled,
  onRegenerate,
  onRetry,
  onApproveMemory,
  onDismissMemory,
}) => {
  const [copied, setCopied] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);

  const isUser = message.role === 'user';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] sm:max-w-[76%] rounded-2xl rounded-br-md bg-gradient-to-br from-[#FF6B00] to-[#E65500] text-[#121216] px-4 py-3 shadow-[0_8px_24px_-12px_rgba(255,107,0,0.6)]">
          <p className="text-sm sm:text-[14.5px] font-medium leading-relaxed whitespace-pre-wrap break-words">
            {message.content}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <div
        aria-hidden="true"
        className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FF6B00] via-[#8B5CF6] to-[#22D3EE] p-[1.5px] shrink-0 mt-0.5 shadow-[0_0_16px_-4px_rgba(139,92,246,0.55)]"
      >
        <div className="w-full h-full rounded-[10px] bg-[#14141B] flex items-center justify-center">
          <Sparkles className="w-4 h-4 text-[#FF8533]" />
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-2 max-w-[90%] sm:max-w-[84%]">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-display font-extrabold tracking-wide text-white">SENPAI</span>
          {message.toolsUsed && message.toolsUsed.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {message.toolsUsed.map((toolName) => {
                const info = TOOL_LABELS[toolName] || { label: toolName, icon: 'anime' };
                return (
                  <span
                    key={toolName}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#22D3EE]/10 border border-[#22D3EE]/25 text-[10px] font-semibold text-[#22D3EE]"
                  >
                    {info.icon === 'arena' ? (
                      <Database className="w-2.5 h-2.5" />
                    ) : (
                      <Tv className="w-2.5 h-2.5" />
                    )}
                    {info.label}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div
          className={`rounded-2xl rounded-tl-md px-4 py-3.5 border ${
            message.isError
              ? 'bg-[#25151B] border-[#EC4899]/40 text-pink-100'
              : 'bg-[#1A1A22] border-white/[0.09]'
          }`}
        >
          {message.isError ? (
            <div className="space-y-2.5">
              <div className="flex items-start gap-2 text-sm text-pink-100">
                <AlertCircle className="w-4 h-4 text-[#EC4899] shrink-0 mt-0.5" />
                <span>{message.content}</span>
              </div>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EC4899]/20 hover:bg-[#EC4899]/30 border border-[#EC4899]/40 text-xs font-bold text-pink-100 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
              )}
            </div>
          ) : (
            <>
              <SafeMarkdownContent content={message.content || ' '} />
              {message.isStreaming && (
                <span
                  aria-label="Generating response"
                  className="inline-block w-2 h-4 ml-1 align-middle bg-[#FF8533] animate-pulse rounded-sm"
                />
              )}
            </>
          )}
        </div>

        {/* Explicit user-approved memory suggestion */}
        {!message.isStreaming &&
          !message.isError &&
          memoryEnabled &&
          message.suggestedMemory &&
          onApproveMemory && (
            <div className="rounded-xl bg-[#161522] border border-[#8B5CF6]/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <BookmarkPlus className="w-4 h-4 text-[#8B5CF6] shrink-0" />
                <span className="text-[#D6D6E4] truncate">
                  Save to SENPAI memory?{' '}
                  <strong className="text-white">&ldquo;{message.suggestedMemory}&rdquo;</strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={savingMemory}
                  onClick={async () => {
                    if (!message.suggestedMemory) return;
                    setSavingMemory(true);
                    try {
                      await onApproveMemory(message.suggestedMemory);
                      onDismissMemory?.(message.id);
                    } finally {
                      setSavingMemory(false);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#8B5CF6] hover:bg-[#9D74F8] text-white font-bold text-[11px] transition-colors disabled:opacity-50"
                >
                  {savingMemory ? 'Saving...' : 'Approve & Save'}
                </button>
                <button
                  type="button"
                  onClick={() => onDismissMemory?.(message.id)}
                  aria-label="Dismiss memory suggestion"
                  className="p-1 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

        {/* Message action controls */}
        {!message.isStreaming && !message.isError && message.content.trim().length > 0 && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#9C9CB0] hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-emerald-300" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  Copy
                </>
              )}
            </button>

            {isLatestAssistant && onRegenerate && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#9C9CB0] hover:text-[#FF8533] hover:bg-white/[0.06] transition-colors disabled:opacity-40"
              >
                <RefreshCw className="w-3 h-3" />
                Regenerate
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
