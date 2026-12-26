import fs from 'node:fs';
import path from 'node:path';
import { getMediaStorageDir } from './mediaStore.ts';

export const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

const SAFE_USER_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface DetectedImageType {
  extension: '.png' | '.jpg' | '.webp';
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export interface StoredAvatarRecord {
  userId: string;
  filename: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  sizeBytes: number;
  updatedAt: string;
}

export function isValidAvatarUserId(userId: string): boolean {
  return SAFE_USER_ID_PATTERN.test(userId);
}

/**
 * Validates real image bytes by magic header instead of trusting MIME headers or file extensions.
 * Explicitly accepts only PNG, JPEG, and WebP (SVG/HTML/executables are rejected).
 */
export function detectAvatarImageType(buffer: Buffer): DetectedImageType | null {
  if (!buffer || buffer.length < 12) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { extension: '.png', mimeType: 'image/png' };
  }

  // JPEG signature: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: '.jpg', mimeType: 'image/jpeg' };
  }

  // WebP signature: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { extension: '.webp', mimeType: 'image/webp' };
  }

  return null;
}

export function getAvatarsStorageDir(): string {
  return path.resolve(getMediaStorageDir(), 'avatars');
}

function getAvatarIndexPath(): string {
  return path.join(getAvatarsStorageDir(), 'index.json');
}

function ensureAvatarsDir(): void {
  const dir = getAvatarsStorageDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  }
}

export function resolveConfinedAvatarPath(filename: string): string {
  const baseDir = getAvatarsStorageDir();
  const safeBaseName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeBaseName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved avatar path escapes storage boundary.');
  }
  return resolved;
}

function loadAvatarIndex(): Record<string, StoredAvatarRecord> {
  try {
    ensureAvatarsDir();
    const indexPath = getAvatarIndexPath();
    if (!fs.existsSync(indexPath)) return {};
    const raw = fs.readFileSync(indexPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, StoredAvatarRecord>)
      : {};
  } catch (err) {
    console.error('Failed to read avatar index:', err);
    return {};
  }
}

function saveAvatarIndex(index: Record<string, StoredAvatarRecord>): void {
  ensureAvatarsDir();
  const indexPath = getAvatarIndexPath();
  const tmpPath = `${indexPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(index, null, 2), { encoding: 'utf8', mode: 0o640 });
  fs.renameSync(tmpPath, indexPath);
}

export function saveUserAvatar(userId: string, bytes: Buffer): StoredAvatarRecord {
  if (!isValidAvatarUserId(userId)) {
    throw new Error('Invalid user identifier for avatar storage.');
  }
  if (bytes.length === 0) {
    throw new Error('Image file is empty.');
  }
  if (bytes.length > MAX_AVATAR_UPLOAD_BYTES) {
    throw new Error('Profile photo exceeds the 2 MB limit.');
  }
  const detected = detectAvatarImageType(bytes);
  if (!detected) {
    throw new Error('Only PNG, JPEG, or WebP images are supported.');
  }

  ensureAvatarsDir();
  const index = loadAvatarIndex();
  const previous = index[userId];

  const filename = `avatar_${userId}${detected.extension}`;
  const finalPath = resolveConfinedAvatarPath(filename);
  const tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}`;

  fs.writeFileSync(tmpPath, bytes, { mode: 0o640 });
  fs.renameSync(tmpPath, finalPath);

  if (previous && previous.filename !== filename) {
    try {
      const oldPath = resolveConfinedAvatarPath(previous.filename);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore cleanup failures for stale extensions
    }
  }

  const record: StoredAvatarRecord = {
    userId,
    filename,
    mimeType: detected.mimeType,
    sizeBytes: bytes.length,
    updatedAt: new Date().toISOString(),
  };
  index[userId] = record;
  saveAvatarIndex(index);
  return record;
}

export function getUserAvatar(userId: string): { record: StoredAvatarRecord; filePath: string } | null {
  if (!isValidAvatarUserId(userId)) return null;
  const index = loadAvatarIndex();
  const record = index[userId];
  if (!record) return null;
  try {
    const filePath = resolveConfinedAvatarPath(record.filename);
    if (!fs.existsSync(filePath)) return null;
    return { record, filePath };
  } catch {
    return null;
  }
}

export function deleteUserAvatar(userId: string): boolean {
  if (!isValidAvatarUserId(userId)) return false;
  const index = loadAvatarIndex();
  const existing = index[userId];
  if (!existing) return false;
  try {
    const filePath = resolveConfinedAvatarPath(existing.filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore missing file on disk
  }
  delete index[userId];
  saveAvatarIndex(index);
  return true;
}
