import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredVideoAsset {
  videoId: string;
  originalFilename: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  title: string;
  storageBackend: 'platform_disk' | 'firebase_storage';
  storageFilename: string;
  captionsFilename?: string;
  captionLabel?: string;
  durationSeconds?: number;
  uploadedBy: string;
  uploadedByEmail: string;
  createdAt: string;
}

export interface MediaPlaybackTicketPayload {
  vid: string;
  uid: string;
  cid: string;
  wid: string;
  bid: string;
  preview: boolean;
  exp: number;
}

export const SUPPORTED_VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.mov', '.ogg']);

export const SUPPORTED_VIDEO_MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
};

export const MAX_VIDEO_UPLOAD_BYTES =
  Math.max(10, Math.min(500, Number(process.env.MAX_VIDEO_UPLOAD_MB || 150))) * 1024 * 1024;
export const MAX_CAPTIONS_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const PLAYBACK_TICKET_TTL_SECONDS = 45 * 60; // 45 minutes

const VIDEO_ID_PATTERN = /^vid_[a-zA-Z0-9_-]{6,64}$/;

const FALLBACK_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getMediaSigningSecret(): string {
  const configured = process.env.MEDIA_SIGNING_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : FALLBACK_SIGNING_SECRET;
}

export function getMediaStorageDir(): string {
  const configured = process.env.MEDIA_STORAGE_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), 'media_storage'));
}

function getMetadataIndexPath(): string {
  return path.join(getMediaStorageDir(), 'assets.json');
}

function ensureStorageDir(): void {
  const dir = getMediaStorageDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  }
}

export function isValidVideoId(videoId: string): boolean {
  return VIDEO_ID_PATTERN.test(videoId);
}

export function resolveConfinedMediaPath(filename: string): string {
  const baseDir = getMediaStorageDir();
  const safeBaseName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeBaseName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved media path escapes storage boundary.');
  }
  return resolved;
}

export function loadVideoAssets(): StoredVideoAsset[] {
  try {
    ensureStorageDir();
    const indexPath = getMetadataIndexPath();
    if (!fs.existsSync(indexPath)) return [];
    const raw = fs.readFileSync(indexPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredVideoAsset[]) : [];
  } catch (err) {
    console.error('Failed to read media assets index:', err);
    return [];
  }
}

function saveVideoAssets(assets: StoredVideoAsset[]): void {
  ensureStorageDir();
  const indexPath = getMetadataIndexPath();
  const tmpPath = `${indexPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(assets, null, 2), { encoding: 'utf8', mode: 0o640 });
  fs.renameSync(tmpPath, indexPath);
}

export function getVideoAsset(videoId: string): StoredVideoAsset | null {
  if (!isValidVideoId(videoId)) return null;
  const assets = loadVideoAssets();
  return assets.find((a) => a.videoId === videoId) ?? null;
}

export function generateVideoId(): string {
  return `vid_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

export function sanitizeOriginalFilename(raw: string): string {
  const base = path.basename(raw || 'lesson.mp4');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '').slice(0, 120);
  return cleaned || 'lesson.mp4';
}

export function resolveVideoExtension(filename: string, mimeType: string): string | null {
  const extFromName = path.extname(filename).toLowerCase();
  if (SUPPORTED_VIDEO_EXTENSIONS.has(extFromName)) {
    return extFromName;
  }
  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
  if (normalizedMime === 'video/mp4') return '.mp4';
  if (normalizedMime === 'video/webm') return '.webm';
  if (normalizedMime === 'video/ogg' || normalizedMime === 'application/ogg') return '.ogg';
  if (normalizedMime === 'video/quicktime') return '.mov';
  if (normalizedMime === 'video/x-m4v') return '.m4v';
  return null;
}

/**
 * Verifies real container magic bytes so disguised executables/HTML cannot be uploaded as video.
 */
export function hasValidVideoMagicBytes(header: Buffer, ext: string): boolean {
  if (header.length < 12) return false;
  if (ext === '.mp4' || ext === '.m4v' || ext === '.mov') {
    // ISO Base Media File Format: bytes 4..7 === 'ftyp'
    return header.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.webm') {
    // EBML header: 1A 45 DF A3
    return header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  }
  if (ext === '.ogg') {
    // Ogg capture pattern: 'OggS'
    return header.subarray(0, 4).toString('ascii') === 'OggS';
  }
  return false;
}

export function upsertVideoAsset(asset: StoredVideoAsset): void {
  const assets = loadVideoAssets();
  const idx = assets.findIndex((a) => a.videoId === asset.videoId);
  if (idx >= 0) {
    assets[idx] = asset;
  } else {
    assets.unshift(asset);
  }
  saveVideoAssets(assets);
}

export function attachCaptionsToAsset(params: {
  videoId: string;
  vttContent: Buffer;
  captionLabel: string;
}): StoredVideoAsset | null {
  const existing = getVideoAsset(params.videoId);
  if (!existing) return null;
  const text = params.vttContent.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trimStart().startsWith('WEBVTT')) {
    throw new Error('Captions file must be a valid WebVTT (.vtt) file starting with WEBVTT.');
  }
  if (params.vttContent.length > MAX_CAPTIONS_UPLOAD_BYTES) {
    throw new Error('Captions file exceeds the 2 MB size limit.');
  }

  ensureStorageDir();
  const captionsFilename = `${existing.videoId}.vtt`;
  const targetPath = resolveConfinedMediaPath(captionsFilename);
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, text, { encoding: 'utf8', mode: 0o640 });
  fs.renameSync(tmpPath, targetPath);

  const safeLabel = (params.captionLabel || 'English').trim().slice(0, 48) || 'English';
  const updated: StoredVideoAsset = {
    ...existing,
    captionsFilename,
    captionLabel: safeLabel,
  };
  upsertVideoAsset(updated);
  return updated;
}

export function deleteVideoAsset(videoId: string): boolean {
  if (!isValidVideoId(videoId)) return false;
  const assets = loadVideoAssets();
  const target = assets.find((a) => a.videoId === videoId);
  if (!target) return false;

  const videoPath = resolveConfinedMediaPath(target.storageFilename);
  if (fs.existsSync(videoPath)) {
    fs.unlinkSync(videoPath);
  }
  if (target.captionsFilename) {
    const capPath = resolveConfinedMediaPath(target.captionsFilename);
    if (fs.existsSync(capPath)) {
      fs.unlinkSync(capPath);
    }
  }
  saveVideoAssets(assets.filter((a) => a.videoId !== videoId));
  return true;
}

/**
 * Signs a short-lived HMAC-SHA256 playback ticket scoped to user, video, and cohort/week/block.
 */
export function signMediaPlaybackTicket(params: {
  videoId: string;
  userId: string;
  cohortId: string;
  weekId: string;
  blockId: string;
  preview?: boolean;
  ttlSeconds?: number;
}): { ticket: string; expiresAt: string } {
  const ttl = Math.max(60, Math.min(3600, params.ttlSeconds ?? PLAYBACK_TICKET_TTL_SECONDS));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload: MediaPlaybackTicketPayload = {
    vid: params.videoId,
    uid: params.userId,
    cid: params.cohortId,
    wid: params.weekId,
    bid: params.blockId,
    preview: Boolean(params.preview),
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getMediaSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return {
    ticket: `${payloadB64}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyMediaPlaybackTicket(
  ticket: string | undefined,
  expectedVideoId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): MediaPlaybackTicketPayload | null {
  if (!ticket || typeof ticket !== 'string') return null;
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getMediaSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as MediaPlaybackTicketPayload;
    if (
      !payload ||
      payload.vid !== expectedVideoId ||
      typeof payload.uid !== 'string' ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= nowSeconds
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface ByteRangeResult {
  start: number;
  end: number;
  chunkSize: number;
}

/**
 * Parses an HTTP Range header (e.g., "bytes=0-1023" or "bytes=1024-").
 * Returns 'invalid' if unsatisfiable, or null if no Range header was sent.
 */
export function parseHttpByteRange(
  rangeHeader: string | undefined,
  totalSize: number,
): ByteRangeResult | 'invalid' | null {
  if (!rangeHeader || !rangeHeader.trim()) return null;
  if (totalSize <= 0) return 'invalid';
  const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return 'invalid';

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return 'invalid';

  if (!startStr && endStr) {
    // Suffix byte range: last N bytes
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid';
    const start = Math.max(0, totalSize - suffix);
    const end = totalSize - 1;
    return { start, end, chunkSize: end - start + 1 };
  }

  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0 || start >= totalSize) return 'invalid';

  let end = endStr ? Number(endStr) : totalSize - 1;
  if (!Number.isInteger(end) || end < start) return 'invalid';
  end = Math.min(end, totalSize - 1);

  return { start, end, chunkSize: end - start + 1 };
}
