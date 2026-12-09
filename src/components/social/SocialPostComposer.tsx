import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Lock, Globe, Send, X } from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_UPLOAD_BYTES } from '../../services/chatService';
import { createSocialPost } from '../../services/socialService';
import { SocialPost } from '../../types/social';
import { UserAvatar } from '../AnimeArtwork';

interface SocialPostComposerProps {
  onPostCreated: (post: SocialPost) => void;
}

export const SocialPostComposer: React.FC<SocialPostComposerProps> = ({ onPostCreated }) => {
  const { user, myPublicProfile } = useAuth();
  const { pushToast } = useAniverse();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!user || !myPublicProfile) return null;

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (
      !ALLOWED_IMAGE_MIME_TYPES.includes(
        file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      pushToast('Please choose a JPG, PNG, WebP, or GIF image.', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      pushToast('Image must be 5 MB or smaller.', 'error');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setImageFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const clearImage = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setImageFile(null);
    setPreviewUrl(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!text.trim() && !imageFile) || submitting) return;
    setSubmitting(true);
    try {
      const created = await createSocialPost(myPublicProfile, {
        text,
        imageFile,
      });
      setText('');
      clearImage();
      onPostCreated(created);
      pushToast('Post published to your feed.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not publish post.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-2xl border border-white/[0.1] bg-[#1A1A22] p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start gap-3">
        <UserAvatar
          avatarId={myPublicProfile.avatarId}
          username={myPublicProfile.username}
          photoURL={myPublicProfile.photoURL}
          uid={myPublicProfile.uid}
          size="md"
        />
        <div className="flex-1 min-w-0 space-y-3">
          <textarea
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share a thought, episode reaction, or photo with your followers... (#tags and @handles supported)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#121218] border border-white/[0.1] text-sm text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none resize-none"
          />

          {previewUrl && (
            <div className="relative rounded-2xl overflow-hidden border border-white/15 bg-[#101016] max-h-72">
              <img
                src={previewUrl}
                alt="Selected upload preview"
                className="w-full max-h-72 object-cover"
              />
              <button
                type="button"
                onClick={clearImage}
                aria-label="Remove selected image"
                className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center border border-white/20"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={handlePickImage}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#D6D6E4] hover:text-white transition-colors min-h-[40px]"
              >
                <ImagePlus className="w-4 h-4 text-[#22D3EE]" />
                Add Photo
              </button>

              <span className="inline-flex items-center gap-1 text-[11px] text-[#848499]">
                {myPublicProfile.isPrivate ? (
                  <>
                    <Lock className="w-3 h-3 text-[#EC4899]" />
                    Followers only
                  </>
                ) : (
                  <>
                    <Globe className="w-3 h-3 text-[#22D3EE]" />
                    Public post
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center gap-3">
              {text.length > 0 && (
                <span className="text-[11px] font-mono text-[#848499] tabular-nums">
                  {text.length}/2000
                </span>
              )}
              <button
                type="submit"
                disabled={submitting || (!text.trim() && !imageFile)}
                className="ani-btn-primary inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-50 min-h-[40px] whitespace-nowrap"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {submitting ? 'Publishing...' : 'Post'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
