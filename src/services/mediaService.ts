import { auth } from '../lib/firebase.ts';

export interface MediaStorageStatus {
  ok: boolean;
  activeStorageBackend: 'platform_disk' | 'firebase_storage';
  supportsByteRangeStreaming: boolean;
  maxUploadMb: number;
  supportedExtensions: string[];
  firebaseStorageBucket: string | null;
  firebaseStorageNote: string;
}

export interface UploadedVideoResult {
  ok: boolean;
  videoId: string;
  resourceUrl: string;
  mimeType: string;
  sizeBytes: number;
  originalFilename: string;
  title: string;
  storageBackend: 'platform_disk' | 'firebase_storage';
  hasCaptions: boolean;
  captionLabel: string | null;
}

export interface VideoLibraryItem {
  videoId: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  hasCaptions: boolean;
  captionLabel: string | null;
  storageBackend: 'platform_disk' | 'firebase_storage';
  resourceUrl: string;
  uploadedByEmail: string;
  createdAt: string;
}

export interface PlaybackTicketResponse {
  ok: boolean;
  streamUrl: string;
  captionsUrl: string | null;
  captionLabel: string | null;
  mimeType: string;
  sizeBytes: number;
  originalFilename: string;
  expiresAt: string;
  storageBackend: 'platform_disk' | 'firebase_storage';
}

async function requireIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  return user.getIdToken(forceRefresh);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function fetchMediaStorageStatus(): Promise<MediaStorageStatus> {
  const token = await requireIdToken();
  const res = await fetch('/api/media/status', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as MediaStorageStatus & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Unable to check video storage status.');
  }
  return body;
}

export async function listUploadedVideos(): Promise<VideoLibraryItem[]> {
  const token = await requireIdToken();
  const res = await fetch('/api/media/videos', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as { ok?: boolean; videos?: VideoLibraryItem[]; error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Unable to load uploaded videos.');
  }
  return body.videos ?? [];
}

/**
 * Streams a video binary directly to Express with live upload progress percentage.
 */
export async function uploadCurriculumVideo(params: {
  file: File;
  title?: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadedVideoResult> {
  const token = await requireIdToken();
  return new Promise<UploadedVideoResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media/videos/upload', true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', params.file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(params.file.name));
    xhr.setRequestHeader('X-Mime-Type', params.file.type || 'video/mp4');
    if (params.title) {
      xhr.setRequestHeader('X-Video-Title', encodeURIComponent(params.title));
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0 && params.onProgress) {
        params.onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      let parsed: (UploadedVideoResult & { error?: string }) | null = null;
      try {
        parsed = JSON.parse(xhr.responseText) as UploadedVideoResult & { error?: string };
      } catch {
        reject(new Error('Unexpected server response while uploading video.'));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.ok) {
        resolve(parsed);
      } else {
        reject(new Error(parsed?.error || `Upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network interruption during video upload. Check your connection and retry.'));
    };

    xhr.onabort = () => {
      reject(new Error('Video upload was cancelled.'));
    };

    xhr.send(params.file);
  });
}

export async function uploadVideoCaptions(params: {
  videoId: string;
  file: File;
  label?: string;
}): Promise<{ ok: boolean; videoId: string; hasCaptions: boolean; captionLabel: string }> {
  const token = await requireIdToken();
  const res = await fetch(`/api/media/videos/${encodeURIComponent(params.videoId)}/captions`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'text/vtt; charset=utf-8',
      'X-Caption-Label': encodeURIComponent(params.label?.trim() || 'English'),
    },
    body: params.file,
  });
  const body = (await res.json()) as {
    ok?: boolean;
    videoId?: string;
    hasCaptions?: boolean;
    captionLabel?: string;
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || 'Failed to upload WebVTT captions.');
  }
  return {
    ok: true,
    videoId: body.videoId ?? params.videoId,
    hasCaptions: true,
    captionLabel: body.captionLabel ?? 'English',
  };
}

export async function requestVideoPlaybackTicket(params: {
  videoId: string;
  cohortId?: string;
  weekId?: string;
  blockId?: string;
  preview?: boolean;
  forceTokenRefresh?: boolean;
}): Promise<PlaybackTicketResponse> {
  const token = await requireIdToken(params.forceTokenRefresh);
  const res = await fetch(`/api/media/videos/${encodeURIComponent(params.videoId)}/playback-ticket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      cohortId: params.cohortId ?? '',
      weekId: params.weekId ?? '',
      blockId: params.blockId ?? '',
      preview: Boolean(params.preview),
    }),
  });
  const body = (await res.json()) as PlaybackTicketResponse & { error?: string };
  if (!res.ok || !body.ok) {
    const err = new Error(body.error || 'You do not have permission to play this video.');
    (err as Error & { statusCode?: number }).statusCode = res.status;
    throw err;
  }
  return body;
}
