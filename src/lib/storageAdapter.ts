import { PLATFORM_VIDEO_PATH_PATTERN, isSafeHttpUrl } from '../domain/engine.ts';

export type StorageProviderKind =
  | 'platform_storage'
  | 'firebase_storage'
  | 'external_url'
  | 'pending_storage'
  | 'inline_content';

export type VideoProviderKind =
  | 'platform_video'
  | 'youtube'
  | 'vimeo'
  | 'direct_video'
  | 'external'
  | 'none';

export interface ResolvedMediaAsset {
  adapter: StorageProviderKind;
  safeUrl: string | null;
  videoId: string | null;
  hostLabel: string;
  embedUrl: string | null;
  isDirectVideo: boolean;
  requiresAuthTicket: boolean;
  videoKind: VideoProviderKind;
}

const DIRECT_VIDEO_EXTENSIONS = /\.(mp4|webm|ogg|m4v|mov)(\?|#|$)/i;

/**
 * Resolves a content block resourceUrl into a safe storage/playback descriptor.
 * Supports:
 * - Uploaded FIRST CLASS server-stored videos (/api/media/videos/vid_...) with auth-gated streaming tickets
 * - Firebase Cloud Storage HTTPS URLs (firebasestorage.googleapis.com)
 * - Direct HTTPS video URLs (.mp4/.webm/.ogg/.m4v/.mov)
 * - YouTube and Vimeo embeds
 */
export function resolveMediaAsset(rawUrl?: string, blockType?: string): ResolvedMediaAsset {
  if (!rawUrl || !rawUrl.trim()) {
    return {
      adapter: blockType === 'text_lesson' || blockType === 'reflection' ? 'inline_content' : 'pending_storage',
      safeUrl: null,
      videoId: null,
      hostLabel: 'Not linked yet',
      embedUrl: null,
      isDirectVideo: false,
      requiresAuthTicket: false,
      videoKind: 'none',
    };
  }

  const trimmed = rawUrl.trim();
  const platformMatch = trimmed.match(PLATFORM_VIDEO_PATH_PATTERN);
  if (platformMatch) {
    return {
      adapter: 'platform_storage',
      safeUrl: trimmed,
      videoId: platformMatch[1],
      hostLabel: 'FIRST CLASS Secure Media',
      embedUrl: null,
      isDirectVideo: true,
      requiresAuthTicket: true,
      videoKind: 'platform_video',
    };
  }

  if (!isSafeHttpUrl(trimmed)) {
    return {
      adapter: 'pending_storage',
      safeUrl: null,
      videoId: null,
      hostLabel: 'Invalid URL scheme blocked',
      embedUrl: null,
      isDirectVideo: false,
      requiresAuthTicket: false,
      videoKind: 'none',
    };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '');
    let embedUrl: string | null = null;
    let isDirectVideo = false;
    let videoKind: VideoProviderKind = 'external';
    let adapter: StorageProviderKind = 'external_url';
    let videoId: string | null = null;
    let requiresAuthTicket = false;

    const absPlatformMatch = parsed.pathname.match(/^\/api\/media\/videos\/(vid_[a-zA-Z0-9_-]{6,64})(?:\/stream)?$/);
    if (absPlatformMatch) {
      adapter = 'platform_storage';
      videoId = absPlatformMatch[1];
      isDirectVideo = true;
      requiresAuthTicket = true;
      videoKind = 'platform_video';
    } else if (host === 'firebasestorage.googleapis.com') {
      adapter = 'firebase_storage';
      isDirectVideo = DIRECT_VIDEO_EXTENSIONS.test(parsed.pathname) || blockType === 'video';
      videoKind = isDirectVideo ? 'direct_video' : 'external';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      const ytId = parsed.searchParams.get('v');
      if (ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId)) {
        embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}`;
        videoKind = 'youtube';
      }
    } else if (host === 'youtu.be') {
      const ytId = parsed.pathname.slice(1);
      if (ytId && /^[a-zA-Z0-9_-]{6,20}$/.test(ytId)) {
        embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}`;
        videoKind = 'youtube';
      }
    } else if (host === 'vimeo.com') {
      const match = parsed.pathname.match(/^\/(\d{4,15})$/);
      if (match) {
        embedUrl = `https://player.vimeo.com/video/${match[1]}`;
        videoKind = 'vimeo';
      }
    } else if (DIRECT_VIDEO_EXTENSIONS.test(parsed.pathname)) {
      isDirectVideo = true;
      videoKind = 'direct_video';
    }

    return {
      adapter,
      safeUrl: parsed.toString(),
      videoId,
      hostLabel: adapter === 'platform_storage' ? 'FIRST CLASS Secure Media' : adapter === 'firebase_storage' ? 'Firebase Storage' : host,
      embedUrl,
      isDirectVideo,
      requiresAuthTicket,
      videoKind,
    };
  } catch {
    return {
      adapter: 'pending_storage',
      safeUrl: null,
      videoId: null,
      hostLabel: 'Invalid URL',
      embedUrl: null,
      isDirectVideo: false,
      requiresAuthTicket: false,
      videoKind: 'none',
    };
  }
}

export function resolveProviderAdapterForUrl(
  resourceUrl: string,
  blockType: string,
): StorageProviderKind {
  const resolved = resolveMediaAsset(resourceUrl, blockType);
  return resolved.adapter;
}
