import { PersistedUserState } from '../types/user';

export const AVATAR_PRESETS = [
  { id: 'eclipse-crest', label: 'Cyan Horizon', accent: '#06B6D4', secondary: '#1D4ED8' },
  { id: 'crimson-wing', label: 'Crimson Wing', accent: '#F43F5E', secondary: '#EA580C' },
  { id: 'astral-orbit', label: 'Astral Orbit', accent: '#38BDF8', secondary: '#0F766E' },
  { id: 'jade-katana', label: 'Emerald Blade', accent: '#10B981', secondary: '#065F46' },
  { id: 'amber-apex', label: 'Velocity Apex', accent: '#F59E0B', secondary: '#DC2626' },
  { id: 'violet-grimoire', label: 'Magenta Nova', accent: '#EC4899', secondary: '#BE185D' },
];

export const INITIAL_USER_STATE: PersistedUserState = {
  version: 2,
  profile: {
    uid: 'local-user-01',
    username: 'KuroSora',
    handle: '@kurosora_ani',
    bio: 'Tracking seasonal standouts, classic anime films, and late-night action arcs. Powered by real AniList metadata.',
    avatarId: 'eclipse-crest',
    joinedDate: 'December 2026',
    favoriteGenre: 'Action',
    contentFilter: 'standard',
  },
  watchlist: {},
  userBattles: [],
  battleVotes: {},
  battleExtraVotes: {},
  battleComments: [],
  pollVotes: {},
  pollExtraVotes: {},
  posts: [
    {
      id: 'post-debate-format',
      type: 'Debate',
      title: 'Are tight 12-episode anime seasons better than long-running 50+ episode epics?',
      content:
        'Modern single-cour productions deliver feature-film animation quality every week with zero filler, while longer series give casts room to breathe and evolve over dozens of arcs. Which format makes for a more memorable anime experience?',
      debateSides: ['12-Ep Precision', 'Long-Running Epics'],
      authorName: 'Nolan Kai',
      authorHandle: '@nolankai',
      authorAvatarId: 'astral-orbit',
      createdAt: '3 hours ago',
      likes: 142,
      comments: [
        {
          id: 'c-201',
          authorName: 'TacticianVal',
          authorHandle: '@tactician_val',
          authorAvatarId: 'violet-grimoire',
          content:
            '24-episode two-cour seasons are the sweet spot—enough room for a mid-season shift without pacing bloat.',
          createdAt: '2 hours ago',
          likes: 39,
        },
      ],
    },
    {
      id: 'post-discussion-gems',
      type: 'Discussion',
      title: 'What hidden-gem anime deserves way more attention this year?',
      content:
        'Drop your favorite under-watched series with an 8+ rating that rarely makes mainstream top-10 lists. Looking for standout mysteries, thrillers, or slice-of-life picks to add to My Anime.',
      authorName: 'Rina Mori',
      authorHandle: '@rinamori',
      authorAvatarId: 'jade-katana',
      createdAt: '6 hours ago',
      likes: 88,
      comments: [],
    },
  ],
};
