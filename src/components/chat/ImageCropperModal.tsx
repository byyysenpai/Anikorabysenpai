import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  Move,
  RotateCcw,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
} from '../../services/chatService';

interface ImageCropperModalProps {
  open: boolean;
  title?: string;
  hasExistingIcon: boolean;
  onClose: () => void;
  onSave: (croppedBlob: Blob, croppedDataUrl: string) => Promise<void>;
  onRemove?: () => Promise<void>;
}

const VIEWPORT_SIZE = 248;
const OUTPUT_SIZE = 256;

export const ImageCropperModal: React.FC<ImageCropperModalProps> = ({
  open,
  title = 'Update Group Picture',
  hasExistingIcon,
  onClose,
  onSave,
  onRemove,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) {
      setError(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setNaturalSize(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
    }
  }, [open]);

  if (!open) return null;

  const baseScale = naturalSize
    ? Math.max(VIEWPORT_SIZE / naturalSize.w, VIEWPORT_SIZE / naturalSize.h)
    : 1;

  const clampOffset = (nextX: number, nextY: number, currentZoom: number) => {
    if (!naturalSize) return { x: 0, y: 0 };
    const renderedW = naturalSize.w * baseScale * currentZoom;
    const renderedH = naturalSize.h * baseScale * currentZoom;
    const maxX = Math.max(0, (renderedW - VIEWPORT_SIZE) / 2);
    const maxY = Math.max(0, (renderedH - VIEWPORT_SIZE) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (
      !ALLOWED_IMAGE_MIME_TYPES.includes(
        file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      setError('Please select a JPG, PNG, WebP, or GIF image.');
      return;
    }

    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      setError('Image is too large. Maximum file size is 5 MB.');
      return;
    }

    setError(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    imgRef.current = img;
    setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!previewUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    setOffset(clampOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy, zoom));
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleZoomChange = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(3, nextZoom));
    setZoom(clamped);
    setOffset((prev) => clampOffset(prev.x, prev.y, clamped));
  };

  const handleCropAndSave = async () => {
    if (!imgRef.current || !naturalSize || saving) return;
    setSaving(true);
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');

      const totalScale = baseScale * zoom;
      const ratio = OUTPUT_SIZE / VIEWPORT_SIZE;
      const drawW = naturalSize.w * totalScale * ratio;
      const drawH = naturalSize.h * totalScale * ratio;
      const drawX = (OUTPUT_SIZE - drawW) / 2 + offset.x * ratio;
      const drawY = (OUTPUT_SIZE - drawH) / 2 + offset.y * ratio;

      ctx.fillStyle = '#14141B';
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      ctx.drawImage(imgRef.current, drawX, drawY, drawW, drawH);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode cropped image.'))),
          'image/jpeg',
          0.86
        );
      });

      await onSave(blob, dataUrl);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save group picture.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveIcon = async () => {
    if (!onRemove || removing) return;
    setRemoving(true);
    setError(null);
    try {
      await onRemove();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove group picture.');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 p-5 sm:p-6 space-y-5 shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-[#FF6B00]" />
            <h2 className="font-display text-lg font-extrabold text-white">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image cropper"
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          onChange={handleFileChange}
          className="hidden"
        />

        {!previewUrl ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-10 px-6 rounded-2xl border-2 border-dashed border-[#FF6B00]/45 hover:border-[#FF6B00] bg-[#13131A] hover:bg-[#191722] transition-all flex flex-col items-center justify-center gap-3 text-center"
            >
              <div className="w-14 h-14 rounded-2xl bg-[#FF6B00]/15 border border-[#FF6B00]/35 flex items-center justify-center text-[#FF8533]">
                <Upload className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="font-display text-sm font-bold text-white">
                  Choose image from device gallery
                </div>
                <p className="text-xs text-[#9C9CB0]">
                  JPG, PNG, WebP, or GIF · Max 5 MB · Crop &amp; zoom before saving
                </p>
              </div>
            </button>

            {hasExistingIcon && onRemove && (
              <button
                type="button"
                disabled={removing}
                onClick={() => void handleRemoveIcon()}
                className="w-full py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-xs font-bold text-rose-200 inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {removing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                Remove Current Group Icon
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Interactive Drag & Zoom Circular Crop Stage */}
            <div className="flex flex-col items-center gap-2.5">
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={(e) => {
                  e.preventDefault();
                  handleZoomChange(zoom + (e.deltaY < 0 ? 0.12 : -0.12));
                }}
                style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE }}
                className={`relative overflow-hidden rounded-full border-2 border-[#FF6B00] bg-[#101016] shadow-[0_0_32px_-8px_rgba(255,107,0,0.55)] select-none touch-none ${
                  dragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                <img
                  src={previewUrl}
                  alt="Group icon preview"
                  onLoad={handleImageLoad}
                  draggable={false}
                  style={{
                    width: naturalSize ? `${naturalSize.w * baseScale}px` : '100%',
                    height: naturalSize ? `${naturalSize.h * baseScale}px` : '100%',
                    transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
                    left: '50%',
                    top: '50%',
                    maxWidth: 'none',
                  }}
                  className="absolute pointer-events-none select-none"
                />
              </div>

              <div className="inline-flex items-center gap-1.5 text-[11px] text-[#9C9CB0]">
                <Move className="w-3.5 h-3.5 text-[#FF8533]" />
                Drag to reposition · Pinch or slide to zoom
              </div>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-3 px-2">
              <button
                type="button"
                onClick={() => handleZoomChange(zoom - 0.15)}
                aria-label="Zoom out"
                className="p-1.5 rounded-lg bg-white/[0.06] text-[#D6D6E4] hover:text-white"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <input
                type="range"
                min={1}
                max={3}
                step={0.02}
                value={zoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                aria-label="Zoom level"
                className="flex-1 accent-[#FF6B00]"
              />
              <button
                type="button"
                onClick={() => handleZoomChange(zoom + 0.15)}
                aria-label="Zoom in"
                className="p-1.5 rounded-lg bg-white/[0.06] text-[#D6D6E4] hover:text-white"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                title="Reset crop"
                className="p-1.5 rounded-lg bg-white/[0.06] text-[#D6D6E4] hover:text-white"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-bold text-[#E8E8F0]"
              >
                Pick Another
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.06] text-xs font-bold text-[#B8B8C7] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleCropAndSave()}
                  className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {saving ? 'Saving...' : 'Save Icon'}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-[#EC4899]/15 border border-[#EC4899]/40 px-3.5 py-2.5 text-xs font-medium text-pink-100">
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
