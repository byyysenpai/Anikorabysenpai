import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  Cpu,
  Dumbbell,
  Film,
  Gamepad2,
  GraduationCap,
  Laugh,
  Loader2,
  Music,
  Palette,
  Shirt,
  Sparkles,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useSocial } from '../../context/SocialContext';
import { INTEREST_CATEGORIES } from '../../types/social';

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  'anime-manga': <Sparkles className="w-4 h-4" />,
  gaming: <Gamepad2 className="w-4 h-4" />,
  technology: <Cpu className="w-4 h-4" />,
  music: <Music className="w-4 h-4" />,
  'art-design': <Palette className="w-4 h-4" />,
  fitness: <Dumbbell className="w-4 h-4" />,
  'movies-tv': <Film className="w-4 h-4" />,
  'memes-humour': <Laugh className="w-4 h-4" />,
  sports: <Trophy className="w-4 h-4" />,
  lifestyle: <Sun className="w-4 h-4" />,
  education: <GraduationCap className="w-4 h-4" />,
  photography: <Camera className="w-4 h-4" />,
  fashion: <Shirt className="w-4 h-4" />,
  'books-writing': <BookOpen className="w-4 h-4" />,
};

export const InterestOnboardingModal: React.FC = () => {
  const { user, myPublicProfile, updateSocialProfile } = useAuth();
  const { onboardingOpen, closeOnboardingModal } = useSocial();
  const { pushToast } = useAniverse();

  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (onboardingOpen) {
      setSelected(myPublicProfile?.interests ?? []);
    }
  }, [onboardingOpen, myPublicProfile?.interests]);

  if (!onboardingOpen || !user) return null;

  const toggleCategory = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateSocialProfile({
        interests: selected,
        onboardingCompleted: true,
      });
      pushToast(
        selected.length > 0
          ? `Saved ${selected.length} interest${selected.length === 1 ? '' : 's'} to your ANIKORA profile.`
          : 'Welcome to ANIKORA! You can choose interests anytime in Profile settings.',
        'success'
      );
      closeOnboardingModal();
    } catch {
      pushToast('Could not save your interests right now. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    try {
      await updateSocialProfile({
        onboardingCompleted: true,
      });
      closeOnboardingModal();
    } catch {
      closeOnboardingModal();
    } finally {
      setSaving(false);
    }
  };

  const isFirstTime = myPublicProfile?.onboardingCompleted !== true;

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full max-w-2xl rounded-3xl bg-[#16161D] border border-white/15 shadow-2xl overflow-hidden my-auto ani-modal-enter">
        <div aria-hidden="true" className="h-1 w-full ani-accent-bar" />

        <div className="p-6 sm:p-8 space-y-6">
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-bold tracking-wider uppercase text-[#FF8533]">
                {isFirstTime ? 'Welcome to ANIKORA' : 'Personalize Your World'}
              </p>
              <h2
                id="onboarding-title"
                className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight"
              >
                What are you into?
              </h2>
              <p className="text-sm text-[#B8B8C7] max-w-xl">
                Pick as many topics as you like to highlight your interests on your profile and help surface people with shared tastes. You can change these anytime.
              </p>
            </div>
            {!isFirstTime && (
              <button
                type="button"
                onClick={closeOnboardingModal}
                aria-label="Close interests selector"
                className="p-2 rounded-xl text-[#9C9CB0] hover:text-white hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* 14-Category Multi-Select Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[46vh] overflow-y-auto pr-1">
            {INTEREST_CATEGORIES.map((cat) => {
              const active = selected.includes(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => toggleCategory(cat.id)}
                  className={`text-left p-3.5 rounded-2xl border transition-all flex items-start gap-3 min-h-[64px] ${
                    active
                      ? 'bg-[#FF6B00]/14 border-[#FF6B00]/70 shadow-[0_0_20px_-10px_rgba(255,107,0,0.65)]'
                      : 'bg-[#1D1D26] border-white/[0.08] hover:border-white/25 hover:bg-[#23232F]'
                  }`}
                >
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
                    style={{
                      backgroundColor: `${cat.accent}20`,
                      borderColor: `${cat.accent}45`,
                      color: cat.accent,
                    }}
                  >
                    {CATEGORY_ICONS[cat.id]}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">{cat.label}</span>
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                          active
                            ? 'bg-[#FF6B00] border-[#FF6B00] text-[#121216]'
                            : 'border-white/20 bg-transparent'
                        }`}
                      >
                        {active && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                    </div>
                    <p className="text-xs text-[#9C9CB0] mt-0.5 line-clamp-1">{cat.description}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-[#9C9CB0] tabular-nums">
              {selected.length === 0
                ? 'Select any topics that fit your vibe (optional)'
                : `${selected.length} topic${selected.length === 1 ? '' : 's'} selected`}
            </span>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void (isFirstTime ? handleSkip() : closeOnboardingModal())}
                className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-bold text-[#D6D6E4] transition-colors whitespace-nowrap"
              >
                {isFirstTime ? 'Skip for now' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? 'Saving...' : isFirstTime ? 'Continue to ANIKORA' : 'Save Interests'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
