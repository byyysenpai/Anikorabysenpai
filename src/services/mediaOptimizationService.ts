// Client-side Image Optimization Pipeline for ANIKORA Social Posts & Profile/Group Media
// - Resizes large images before upload
// - Converts suitable images to WebP when browser supports encoding (JPEG fallback)
// - Generates lightweight thumbnails for fast feed/grid previews
// - Computes SHA-256 content hashes to avoid duplicate uploads
// - Enforces strict size limits and immutable CDN cache headers

export const MAX_IMAGE_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB raw file limit
export const ALLOWED_SOCIAL_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const IMMUTABLE_STORAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export interface OptimizedImageResult {
  blob: Blob;
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
  extension: 'webp' | 'jpg';
  width: number;
  height: number;
  originalBytes: number;
  optimizedBytes: number;
  contentHash: string;
  thumbnail?: {
    blob: Blob;
    dataUrl: string;
    width: number;
    height: number;
  };
}

let cachedWebpSupport: boolean | null = null;

export function supportsWebpEncoding(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') {
    cachedWebpSupport = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    cachedWebpSupport = canvas.toDataURL('image/webp', 0.8).startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32);
    }
  } catch {
    // Fallback below if crypto.subtle unavailable
  }
  return `sz_${blob.size}_${blob.type.replace(/[^a-z0-9]/gi, '')}`;
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  initialQuality: number,
  maxDataUrlChars?: number
): Promise<{ blob: Blob; dataUrl: string }> {
  let quality = initialQuality;
  let dataUrl = canvas.toDataURL(mimeType, quality);

  if (maxDataUrlChars) {
    while (dataUrl.length > maxDataUrlChars && quality > 0.34) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL(mimeType, quality);
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode optimized image.'))),
      mimeType,
      quality
    );
  });

  return { blob, dataUrl };
}

export async function optimizeImageForUpload(
  source: File | Blob,
  options: {
    maxDimension: number;
    quality?: number;
    maxFallbackDataUrlChars?: number;
    generateThumbnail?: boolean;
    thumbnailMaxDimension?: number;
  }
): Promise<OptimizedImageResult> {
  if (source.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error('Image exceeds the 5 MB upload limit.');
  }

  const preferWebp = supportsWebpEncoding();
  const targetMime: 'image/webp' | 'image/jpeg' = preferWebp ? 'image/webp' : 'image/jpeg';
  const extension: 'webp' | 'jpg' = preferWebp ? 'webp' : 'jpg';
  const initialQuality = options.quality ?? (preferWebp ? 0.8 : 0.82);

  const bitmap = await createImageBitmap(source);
  try {
    const scale = Math.min(1, options.maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable in this browser.');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);

    const encoded = await encodeCanvas(
      canvas,
      targetMime,
      initialQuality,
      options.maxFallbackDataUrlChars
    );

    let thumbnail: OptimizedImageResult['thumbnail'];
    if (options.generateThumbnail) {
      const thumbMax = options.thumbnailMaxDimension ?? 320;
      const thumbScale = Math.min(1, thumbMax / Math.max(bitmap.width, bitmap.height));
      const tw = Math.max(1, Math.round(bitmap.width * thumbScale));
      const th = Math.max(1, Math.round(bitmap.height * thumbScale));
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = tw;
      thumbCanvas.height = th;
      const tCtx = thumbCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(bitmap, 0, 0, tw, th);
        const thumbEncoded = await encodeCanvas(thumbCanvas, targetMime, 0.72, 48_000);
        thumbnail = {
          blob: thumbEncoded.blob,
          dataUrl: thumbEncoded.dataUrl,
          width: tw,
          height: th,
        };
      }
    }

    const contentHash = await computeBlobSha256(encoded.blob);

    return {
      blob: encoded.blob,
      dataUrl: encoded.dataUrl,
      mimeType: targetMime,
      extension,
      width,
      height,
      originalBytes: source.size,
      optimizedBytes: encoded.blob.size,
      contentHash,
      thumbnail,
    };
  } finally {
    bitmap.close();
  }
}
