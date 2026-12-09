/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AnimeDetailView } from './components/AnimeDetailView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { InterestOnboardingModal } from './components/social/InterestOnboardingModal';
import { FloatingSenpaiAdminCompanion } from './components/watch/FloatingSenpaiAdminCompanion';
import { WatchAdminModal } from './components/watch/WatchAdminModal';
import { AniverseProvider, useAniverse } from './context/AniverseContext';
import { AuthProvider } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { SocialProvider } from './context/SocialContext';
import { WatchProvider } from './context/WatchContext';
import { ArenaPage } from './pages/ArenaPage';
import { ChatsPage } from './pages/ChatsPage';
import { CommunityPage } from './pages/CommunityPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { HomePage } from './pages/HomePage';
import { MyAnimePage } from './pages/MyAnimePage';
import { ProfilePage } from './pages/ProfilePage';
import { SenpaiPage } from './pages/SenpaiPage';
import { SocialFeedPage } from './pages/SocialFeedPage';

const AniverseRouter: React.FC = () => {
  const { activeTab, selectedAnimeId, selectedWatchEpisodeId } = useAniverse();

  const renderPage = () => {
    if (selectedAnimeId !== null) {
      return (
        <AnimeDetailView
          key={`${selectedAnimeId}-${selectedWatchEpisodeId ?? 'detail'}`}
          animeId={selectedAnimeId}
          initialEpisodeId={selectedWatchEpisodeId}
        />
      );
    }

    switch (activeTab) {
      case 'home':
        return <HomePage />;
      case 'feed':
        return <SocialFeedPage />;
      case 'discover':
        return <DiscoverPage />;
      case 'arena':
        return <ArenaPage />;
      case 'my-anime':
        return <MyAnimePage />;
      case 'community':
        return <CommunityPage />;
      case 'chats':
        return <ChatsPage />;
      case 'senpai':
        return <SenpaiPage />;
      case 'profile':
        return <ProfilePage />;
      default:
        return <HomePage />;
    }
  };

  return (
    <Layout>
      {renderPage()}
      <InterestOnboardingModal />
      <WatchAdminModal />
      <FloatingSenpaiAdminCompanion />
    </Layout>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AniverseProvider>
          <WatchProvider>
            <SocialProvider>
              <ChatProvider>
                <AniverseRouter />
              </ChatProvider>
            </SocialProvider>
          </WatchProvider>
        </AniverseProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
