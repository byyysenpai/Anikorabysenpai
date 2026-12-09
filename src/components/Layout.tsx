import React, { useState } from 'react';
import { Menu, MessageCircle, Search, Sparkles, Users, X } from 'lucide-react';
import { NavTab, useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useSocial } from '../context/SocialContext';
import { UserAvatar } from './AnimeArtwork';
import { BrandLogo } from './BrandLogo';
import { GlobalSearchModal } from './GlobalSearchModal';

const PRIMARY_NAV: {
  id: NavTab;
  label: string;
  icon?: 'community' | 'chats' | 'senpai';
}[] = [
  { id: 'home', label: 'Home' },
  { id: 'feed', label: 'Feed' },
  { id: 'discover', label: 'Discover' },
  { id: 'arena', label: 'Arena' },
  { id: 'my-anime', label: 'My Anime' },
  { id: 'community', label: 'Community', icon: 'community' },
  { id: 'chats', label: 'Chats', icon: 'chats' },
  { id: 'senpai', label: 'SENPAI', icon: 'senpai' },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeTab, selectedAnimeId, navigateTo, setIsSearchOpen, state, toasts, dismissToast } =
    useAniverse();
  const { user, myPublicProfile } = useAuth();
  const { totalUnreadCount } = useChat();
  const { incomingRequests } = useSocial();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNav = (tab: NavTab) => {
    navigateTo(tab);
    setMobileMenuOpen(false);
  };

  const viewKey = selectedAnimeId !== null ? `detail-${selectedAnimeId}` : activeTab;
  const displayUsername = myPublicProfile?.username || state.profile.username;
  const displayAvatarId = myPublicProfile?.avatarId || state.profile.avatarId;

  return (
    <div className="min-h-screen flex flex-col text-[#F7F7FA]">
      {/* Sticky Charcoal Glass Header with Animated Brand Accent Strip */}
      <header className="sticky top-0 z-40 h-16 border-b border-white/[0.09] bg-[#121216]/90 backdrop-blur-xl shadow-[0_8px_32px_-12px_rgba(0,0,0,0.7)]">
        <div aria-hidden="true" className="h-[2.5px] w-full ani-accent-bar opacity-95" />
        <div className="max-w-[1280px] h-[calc(100%-2.5px)] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sm:gap-6">
          {/* Zone 1: Signature ANIKORA Wordmark (drop-in mascot ready via BrandLogo) */}
          <button
            type="button"
            onClick={() => handleNav('home')}
            className="hover:brightness-110 active:scale-[0.98] transition-transform whitespace-nowrap shrink-0"
          >
            <BrandLogo size="md" />
          </button>

          {/* Zone 2: Clean single-line navigation links with Community & Chats icons side by side */}
          <nav aria-label="Main navigation" className="hidden md:flex items-center gap-4 lg:gap-6">
            {PRIMARY_NAV.map((item) => {
              const isActive = activeTab === item.id && !selectedAnimeId;
              const isChats = item.id === 'chats';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`relative py-2 inline-flex items-center gap-1.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-[#FF8533]'
                      : 'text-[#B8B8C7] hover:text-white'
                  }`}
                >
                  {item.icon === 'community' && (
                    <Users
                      className={`w-4 h-4 ${isActive ? 'text-[#FF8533]' : 'text-[#9C9CB0]'}`}
                    />
                  )}
                  {item.icon === 'chats' && (
                    <span className="relative inline-flex items-center">
                      <MessageCircle
                        className={`w-4 h-4 ${isActive ? 'text-[#FF8533]' : 'text-[#9C9CB0]'}`}
                      />
                      {totalUnreadCount > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#FF6B00] text-[#121216] text-[10px] font-extrabold flex items-center justify-center leading-none shadow-[0_0_10px_rgba(255,107,0,0.85)]">
                          {totalUnreadCount > 9 ? '9+' : totalUnreadCount}
                        </span>
                      )}
                    </span>
                  )}
                  {item.icon === 'senpai' && (
                    <Sparkles
                      className={`w-4 h-4 ${isActive ? 'text-[#FF8533]' : 'text-[#8B5CF6]'}`}
                    />
                  )}
                  <span>{item.label}</span>
                  {isChats && !isActive && totalUnreadCount > 0 && (
                    <span className="sr-only">({totalUnreadCount} unread)</span>
                  )}
                  {isActive && (
                    <span className="absolute inset-x-0 -bottom-[12px] h-[3px] rounded-full bg-gradient-to-r from-[#FF6B00] via-[#FF8A33] to-[#FACC15] shadow-[0_0_14px_rgba(255,107,0,0.75)]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Global Search + Mobile Chat Quick Icon + Profile + Mobile Drawer Trigger */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              aria-label="Open global anime search"
              className="ani-btn-secondary inline-flex items-center gap-2 h-10 px-3 rounded-xl text-[#F7F7FA] whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4 text-[#FF6B00]" />
              <span className="text-xs font-semibold hidden lg:inline text-[#B8B8C7]">Search</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('profile')}
              className={`inline-flex items-center gap-2.5 pl-1.5 pr-3 py-1.5 rounded-xl border transition-all active:scale-[0.98] whitespace-nowrap shrink-0 ${
                activeTab === 'profile' && !selectedAnimeId
                  ? 'bg-gradient-to-r from-[#FF6B00]/20 via-[#EC4899]/15 to-[#8B5CF6]/20 border-[#FF6B00]/65 text-white shadow-[0_0_22px_-4px_rgba(255,107,0,0.4)]'
                  : 'bg-[#1A1A22] border-white/[0.14] text-[#F7F7FA] hover:border-[#FF6B00]/50 hover:bg-[#23232E]'
              }`}
            >
              <div className="relative">
                <UserAvatar
                  avatarId={displayAvatarId}
                  username={displayUsername}
                  photoURL={myPublicProfile?.photoURL}
                  uid={user?.uid}
                  avatarVersion={myPublicProfile?.avatarUpdatedAt?.toMillis()}
                  size="sm"
                />
                {incomingRequests.length > 0 ? (
                  <span
                    title={`${incomingRequests.length} pending follow request${incomingRequests.length === 1 ? '' : 's'}`}
                    className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-extrabold flex items-center justify-center leading-none ring-2 ring-[#121216] tabular-nums"
                  >
                    {incomingRequests.length > 9 ? '9+' : incomingRequests.length}
                  </span>
                ) : user ? (
                  <span
                    title="Signed in"
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#22D3EE] ring-2 ring-[#121216]"
                  />
                ) : null}
              </div>
              <span className="text-xs font-semibold hidden sm:inline max-w-[100px] truncate">
                {displayUsername}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden relative w-10 h-10 rounded-xl ani-btn-secondary flex items-center justify-center text-[#F7F7FA]"
            >
              {mobileMenuOpen ? <X className="w-5 h-5 text-[#FF8533]" /> : <Menu className="w-5 h-5" />}
              {!mobileMenuOpen && totalUnreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#FF6B00] ring-2 ring-[#121216]" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile slide-down drawer — comfortable 44px touch targets */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-white/10 bg-[#15151C]/98 backdrop-blur-xl px-4 py-3 space-y-1.5 shadow-2xl ani-modal-enter">
            {PRIMARY_NAV.map((item) => {
              const isActive = activeTab === item.id && !selectedAnimeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-between ${
                    isActive
                      ? 'bg-[#FF6B00]/16 text-[#FF8533] border border-[#FF6B00]/45 shadow-[0_0_18px_-6px_rgba(255,107,0,0.4)]'
                      : 'text-[#B8B8C7] hover:bg-white/[0.06] hover:text-white border border-transparent'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    {item.icon === 'community' && <Users className="w-4 h-4" />}
                    {item.icon === 'chats' && <MessageCircle className="w-4 h-4" />}
                    {item.icon === 'senpai' && <Sparkles className="w-4 h-4 text-[#8B5CF6]" />}
                    {item.label}
                  </span>
                  {item.id === 'chats' && totalUnreadCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FF6B00] text-[#121216] text-[11px] font-extrabold tabular-nums">
                      {totalUnreadCount}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => handleNav('profile')}
              className={`w-full text-left px-4 py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-between ${
                activeTab === 'profile' && !selectedAnimeId
                  ? 'bg-[#FF6B00]/16 text-[#FF8533] border border-[#FF6B00]/45 shadow-[0_0_18px_-6px_rgba(255,107,0,0.4)]'
                  : 'text-[#B8B8C7] hover:bg-white/[0.06] hover:text-white border border-transparent'
              }`}
            >
              <span>User Profile</span>
              {incomingRequests.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#EC4899] text-white text-[11px] font-extrabold tabular-nums">
                  {incomingRequests.length}
                </span>
              )}
            </button>
          </div>
        )}
      </header>

      {/* Global Search Modal */}
      <GlobalSearchModal />

      {/* Main Content Container with subtle navigation transition */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div key={viewKey} className="ani-page-enter">
          {children}
        </div>
      </main>

      {/* Charcoal Minimal Footer with ANIKORA Brand Identity */}
      <footer className="border-t border-white/[0.08] mt-14 bg-[#0E0E12]/90">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#848499]">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
            <BrandLogo size="sm" />
            <span aria-hidden="true">·</span>
            <span className="font-semibold tracking-wider text-[#B8B8C7] uppercase text-[10px]">
              YOUR ANIME. YOUR WORLD.
            </span>
            <span aria-hidden="true">·</span>
            <span>Anime data via AniList GraphQL API</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5">
            {PRIMARY_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className="text-[#B8B8C7] hover:text-[#FF8533] transition-colors"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleNav('profile')}
              className="text-[#B8B8C7] hover:text-[#EC4899] transition-colors"
            >
              Profile
            </button>
          </div>
        </div>
      </footer>

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm px-2 sm:px-0"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`ani-toast-enter flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl backdrop-blur-xl ${
                toast.tone === 'success'
                  ? 'bg-[#191E20]/95 border-[#22D3EE]/45 text-cyan-100 shadow-[0_10px_28px_-10px_rgba(34,211,238,0.3)]'
                  : toast.tone === 'error'
                    ? 'bg-[#26161D]/95 border-[#EC4899]/50 text-pink-100 shadow-[0_10px_28px_-10px_rgba(236,72,153,0.3)]'
                    : 'bg-[#1F1B18]/95 border-[#FF6B00]/45 text-orange-100 shadow-[0_10px_28px_-10px_rgba(255,107,0,0.3)]'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-[#B8B8C7] hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
