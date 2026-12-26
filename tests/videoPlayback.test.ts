import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import express from 'express';
import {
  attachCaptionsToAsset,
  deleteVideoAsset,
  getVideoAsset,
  hasValidVideoMagicBytes,
  isValidVideoId,
  parseHttpByteRange,
  resolveConfinedMediaPath,
  resolveVideoExtension,
  sanitizeOriginalFilename,
  signMediaPlaybackTicket,
  upsertVideoAsset,
  verifyMediaPlaybackTicket,
  type StoredVideoAsset,
} from '../server/mediaStore.ts';
import { extractVideoIdFromResourceUrl } from '../server/mediaAuth.ts';
import {
  contentBlockInputSchema,
  isPlatformVideoPath,
  isSafeHttpUrl,
} from '../src/domain/engine.ts';
import {
  isPlaybackCompleted,
  resolveCompletionThresholdRatio,
  resolveMasteryFromPlayback,
  shouldOfferResume,
} from '../src/domain/phaseDEngine.ts';
import { resolveMediaAsset, resolveProviderAdapterForUrl } from '../src/lib/storageAdapter.ts';
import { BlockType, MasteryStatus, SectionKey } from '../src/types/domain.ts';

function withTempMediaDir<T>(fn: (tmpDir: string) => Promise<T> | T): Promise<T> | T {
  const prevDir = process.env.MEDIA_STORAGE_DIR;
  const prevSecret = process.env.MEDIA_SIGNING_SECRET;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-media-test-'));
  process.env.MEDIA_STORAGE_DIR = tmpDir;
  process.env.MEDIA_SIGNING_SECRET = 'test_signing_secret_minimum_length_32_chars';

  const cleanup = () => {
    if (prevDir === undefined) delete process.env.MEDIA_STORAGE_DIR;
    else process.env.MEDIA_STORAGE_DIR = prevDir;
    if (prevSecret === undefined) delete process.env.MEDIA_SIGNING_SECRET;
    else process.env.MEDIA_SIGNING_SECRET = prevSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  try {
    const result = fn(tmpDir);
    if (result instanceof Promise) {
      return result.finally(cleanup);
    }
    cleanup();
    return result;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test('video magic-byte validation accepts real containers and rejects disguised files', () => {
  // Valid MP4 ftyp header
  const mp4Header = Buffer.from([
    0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  assert.equal(hasValidVideoMagicBytes(mp4Header, '.mp4'), true);
  assert.equal(hasValidVideoMagicBytes(mp4Header, '.m4v'), true);
  assert.equal(hasValidVideoMagicBytes(mp4Header, '.mov'), true);

  // Valid WebM EBML header
  const webmHeader = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
  ]);
  assert.equal(hasValidVideoMagicBytes(webmHeader, '.webm'), true);

  // Valid Ogg header
  const oggHeader = Buffer.from('OggS\x00\x02\x00\x00\x00\x00\x00\x00', 'binary');
  assert.equal(hasValidVideoMagicBytes(oggHeader, '.ogg'), true);

  // Reject disguised HTML/script or short buffers
  const htmlHeader = Buffer.from('<!doctype html><html><body>fake</body></html>');
  assert.equal(hasValidVideoMagicBytes(htmlHeader, '.mp4'), false);
  assert.equal(hasValidVideoMagicBytes(htmlHeader, '.webm'), false);
  assert.equal(hasValidVideoMagicBytes(htmlHeader, '.ogg'), false);
  assert.equal(hasValidVideoMagicBytes(Buffer.from('short'), '.mp4'), false);

  assert.equal(resolveVideoExtension('lecture.mp4', 'application/octet-stream'), '.mp4');
  assert.equal(resolveVideoExtension('lecture.bin', 'video/webm; codecs=vp9'), '.webm');
  assert.equal(resolveVideoExtension('malware.exe', 'application/x-msdownload'), null);
});

test('media path confinement and videoId validation block traversal attacks', () => {
  assert.equal(isValidVideoId('vid_abc123_def456'), true);
  assert.equal(isValidVideoId('../vid_abc123'), false);
  assert.equal(isValidVideoId('vid_bad/../../etc/passwd'), false);
  assert.equal(isValidVideoId('arbitrary_id'), false);

  assert.equal(extractVideoIdFromResourceUrl('/api/media/videos/vid_abc123_def456'), 'vid_abc123_def456');
  assert.equal(
    extractVideoIdFromResourceUrl('https://example.com/api/media/videos/vid_abc123_def456/stream?ticket=xyz'),
    'vid_abc123_def456',
  );
  assert.equal(extractVideoIdFromResourceUrl('/api/media/videos/../secret'), null);
  assert.equal(extractVideoIdFromResourceUrl('https://cdn.example.com/lesson.mp4'), null);

  assert.equal(isPlatformVideoPath('/api/media/videos/vid_abc123_def456'), true);
  assert.equal(isPlatformVideoPath('/api/media/videos/vid_abc123_def456/stream'), false);
  assert.equal(isPlatformVideoPath('/api/media/videos/../../etc/passwd'), false);
  assert.equal(isSafeHttpUrl('/api/media/videos/vid_abc123_def456'), true);
  assert.equal(isSafeHttpUrl('/api/other/endpoint'), false);

  assert.equal(sanitizeOriginalFilename('../../etc/passwd'), 'passwd');

  return withTempMediaDir((tmpDir) => {
    const confined = resolveConfinedMediaPath('../../escape.mp4');
    assert.equal(path.dirname(confined), path.resolve(tmpDir));
    assert.equal(path.basename(confined), 'escape.mp4');
  });
});

test('HTTP byte range parser handles partial, open-ended, suffix, and invalid ranges', () => {
  assert.equal(parseHttpByteRange(undefined, 1000), null);
  assert.deepEqual(parseHttpByteRange('bytes=0-199', 1000), {
    start: 0,
    end: 199,
    chunkSize: 200,
  });
  assert.deepEqual(parseHttpByteRange('bytes=500-', 1000), {
    start: 500,
    end: 999,
    chunkSize: 500,
  });
  assert.deepEqual(parseHttpByteRange('bytes=-150', 1000), {
    start: 850,
    end: 999,
    chunkSize: 150,
  });
  assert.deepEqual(parseHttpByteRange('bytes=0-99999', 1000), {
    start: 0,
    end: 999,
    chunkSize: 1000,
  });
  assert.equal(parseHttpByteRange('bytes=1000-1200', 1000), 'invalid');
  assert.equal(parseHttpByteRange('bytes=500-200', 1000), 'invalid');
  assert.equal(parseHttpByteRange('bytes=-', 1000), 'invalid');
  assert.equal(parseHttpByteRange('items=0-10', 1000), 'invalid');
  assert.equal(parseHttpByteRange('bytes=0-10', 0), 'invalid');
});

test('playback tickets validate HMAC signature, videoId scope, and expiry', () =>
  withTempMediaDir(() => {
    const { ticket } = signMediaPlaybackTicket({
      videoId: 'vid_test_123456',
      userId: 'stu_1',
      cohortId: 'coh_alpha',
      weekId: 'wk_1',
      blockId: 'blk_vid_1',
      ttlSeconds: 300,
    });

    const verified = verifyMediaPlaybackTicket(ticket, 'vid_test_123456');
    assert.ok(verified);
    assert.equal(verified.vid, 'vid_test_123456');
    assert.equal(verified.uid, 'stu_1');
    assert.equal(verified.cid, 'coh_alpha');

    // Wrong videoId rejected
    assert.equal(verifyMediaPlaybackTicket(ticket, 'vid_other_999999'), null);

    // Tampered ticket rejected
    const [payload, sig] = ticket.split('.');
    const tamperedSig = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
    assert.equal(verifyMediaPlaybackTicket(`${payload}.${tamperedSig}`, 'vid_test_123456'), null);

    // Expired ticket rejected
    const futureNow = Math.floor(Date.now() / 1000) + 600;
    assert.equal(verifyMediaPlaybackTicket(ticket, 'vid_test_123456', futureNow), null);
  }),
);

test('storage adapter, completion threshold rules, and engagement-only invariant', () => {
  const platformAsset = resolveMediaAsset('/api/media/videos/vid_lesson_001', BlockType.VIDEO);
  assert.equal(platformAsset.adapter, 'platform_storage');
  assert.equal(platformAsset.videoKind, 'platform_video');
  assert.equal(platformAsset.videoId, 'vid_lesson_001');
  assert.equal(platformAsset.requiresAuthTicket, true);
  assert.equal(platformAsset.isDirectVideo, true);
  assert.equal(
    resolveProviderAdapterForUrl('/api/media/videos/vid_lesson_001', BlockType.VIDEO),
    'platform_storage',
  );

  const fbAsset = resolveMediaAsset(
    'https://firebasestorage.googleapis.com/v0/b/my-app.firebasestorage.app/o/lesson.mp4?alt=media',
    BlockType.VIDEO,
  );
  assert.equal(fbAsset.adapter, 'firebase_storage');
  assert.equal(fbAsset.isDirectVideo, true);
  assert.equal(fbAsset.requiresAuthTicket, false);

  const directAsset = resolveMediaAsset('https://cdn.example.org/week1.webm', BlockType.VIDEO);
  assert.equal(directAsset.adapter, 'external_url');
  assert.equal(directAsset.videoKind, 'direct_video');
  assert.equal(directAsset.isDirectVideo, true);

  // Completion threshold clamping and evaluation
  assert.equal(resolveCompletionThresholdRatio(undefined), 0.9);
  assert.equal(resolveCompletionThresholdRatio(75), 0.75);
  assert.equal(resolveCompletionThresholdRatio(5), 0.1);
  assert.equal(resolveCompletionThresholdRatio(150), 1);

  assert.equal(
    isPlaybackCompleted({
      positionSeconds: 70,
      durationSeconds: 100,
      completionThresholdRatio: 0.75,
    }),
    false,
  );
  assert.equal(
    isPlaybackCompleted({
      positionSeconds: 76,
      durationSeconds: 100,
      completionThresholdRatio: 0.75,
    }),
    true,
  );
  assert.equal(
    shouldOfferResume({
      positionSeconds: 76,
      durationSeconds: 100,
      completionThresholdRatio: 0.75,
    }),
    false,
  );
  assert.equal(
    shouldOfferResume({
      positionSeconds: 40,
      durationSeconds: 100,
      completionThresholdRatio: 0.75,
    }),
    true,
  );

  // Zod schema validation accepts platform video URL and completion threshold
  const parsed = contentBlockInputSchema.safeParse({
    sectionKey: SectionKey.LEARN,
    blockType: BlockType.VIDEO,
    title: 'Week 1 Lecture',
    subtitle: '',
    summary: '',
    body: '',
    resourceUrl: '/api/media/videos/vid_lesson_001',
    promptText: '',
    keyTakeaways: [],
    estimatedMinutes: 12,
    required: true,
    downloadAllowed: false,
    videoCompletionPercent: 80,
  });
  assert.equal(parsed.success, true);

  // Invariant: playback NEVER grants Demonstrated mastery
  assert.equal(resolveMasteryFromPlayback(), MasteryStatus.NOT_ASSESSED);
});

test('real ffmpeg MP4 + WebVTT asset supports authenticated HTTP 206 byte-range streaming', async () =>
  withTempMediaDir(async (tmpDir) => {
    const mp4Path = path.join(tmpDir, 'sample.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f', 'lavfi',
        '-i', 'testsrc=duration=2:size=320x180:rate=15',
        '-f', 'lavfi',
        '-i', 'sine=frequency=440:duration=2',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-shortest',
        mp4Path,
      ],
      { stdio: 'pipe' },
    );

    const fileBytes = fs.readFileSync(mp4Path);
    assert.ok(fileBytes.length > 1000);
    assert.equal(hasValidVideoMagicBytes(fileBytes.subarray(0, 16), '.mp4'), true);

    const videoId = 'vid_ffmpeg_real_01';
    const storageFilename = `${videoId}.mp4`;
    fs.renameSync(mp4Path, resolveConfinedMediaPath(storageFilename));

    const asset: StoredVideoAsset = {
      videoId,
      originalFilename: 'week1-demo.mp4',
      mimeType: 'video/mp4',
      extension: '.mp4',
      sizeBytes: fileBytes.length,
      sha256: crypto.createHash('sha256').update(fileBytes).digest('hex'),
      title: 'Week 1 Demo Lecture',
      storageBackend: 'platform_disk',
      storageFilename,
      uploadedBy: 'admin_1',
      uploadedByEmail: 'admin@example.com',
      createdAt: new Date().toISOString(),
    };
    upsertVideoAsset(asset);

    // Attach valid WebVTT captions and confirm invalid captions are rejected
    assert.throws(() =>
      attachCaptionsToAsset({
        videoId,
        vttContent: Buffer.from('NOT A VTT FILE\n00:00.000 --> 00:01.000\nBad'),
        captionLabel: 'English',
      }),
    );

    const vttText = 'WEBVTT\n\n00:00.000 --> 00:01.500\nWelcome to FIRST CLASS.\n';
    const updated = attachCaptionsToAsset({
      videoId,
      vttContent: Buffer.from(vttText, 'utf8'),
      captionLabel: 'English',
    });
    assert.ok(updated?.captionsFilename);

    // Mount minimal streaming routes identical to server.ts
    const app = express();
    app.get('/api/media/videos/:videoId/stream', (req, res) => {
      const vid = req.params.videoId;
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      if (!verifyMediaPlaybackTicket(ticket, vid)) {
        res.status(403).json({ error: 'Invalid or expired ticket.' });
        return;
      }
      const found = getVideoAsset(vid);
      if (!found) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      const fullPath = resolveConfinedMediaPath(found.storageFilename);
      const stat = fs.statSync(fullPath);
      const parsedRange = parseHttpByteRange(req.headers.range, stat.size);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (parsedRange === 'invalid') {
        res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
        return;
      }
      if (parsedRange) {
        res.status(206);
        res.setHeader('Content-Type', found.mimeType);
        res.setHeader('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${stat.size}`);
        res.setHeader('Content-Length', String(parsedRange.chunkSize));
        fs.createReadStream(fullPath, { start: parsedRange.start, end: parsedRange.end }).pipe(res);
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', found.mimeType);
      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(fullPath).pipe(res);
    });

    app.get('/api/media/videos/:videoId/captions', (req, res) => {
      const vid = req.params.videoId;
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      if (!verifyMediaPlaybackTicket(ticket, vid)) {
        res.status(403).json({ error: 'Invalid or expired ticket.' });
        return;
      }
      const found = getVideoAsset(vid);
      if (!found?.captionsFilename) {
        res.status(404).end();
        return;
      }
      res.status(200).setHeader('Content-Type', 'text/vtt; charset=utf-8');
      fs.createReadStream(resolveConfinedMediaPath(found.captionsFilename)).pipe(res);
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // 1. Missing ticket rejected (403)
      const unauth = await fetch(`${base}/api/media/videos/${videoId}/stream`);
      assert.equal(unauth.status, 403);

      // 2. Signed ticket enables HTTP 206 byte-range streaming
      const { ticket } = signMediaPlaybackTicket({
        videoId,
        userId: 'stu_1',
        cohortId: 'coh_alpha',
        weekId: 'wk_1',
        blockId: 'blk_vid_1',
      });

      const rangeRes = await fetch(`${base}/api/media/videos/${videoId}/stream?ticket=${encodeURIComponent(ticket)}`, {
        headers: { Range: 'bytes=0-1023' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(rangeRes.headers.get('content-range'), `bytes 0-1023/${fileBytes.length}`);
      assert.equal(rangeRes.headers.get('content-type'), 'video/mp4');
      assert.equal(rangeRes.headers.get('cache-control'), 'private, no-store');
      const chunk = Buffer.from(await rangeRes.arrayBuffer());
      assert.equal(chunk.length, 1024);
      assert.deepEqual(chunk, fileBytes.subarray(0, 1024));

      // 3. Invalid byte range returns 416
      const badRange = await fetch(`${base}/api/media/videos/${videoId}/stream?ticket=${encodeURIComponent(ticket)}`, {
        headers: { Range: `bytes=${fileBytes.length + 50}-` },
      });
      assert.equal(badRange.status, 416);

      // 4. Captions stream cleanly as text/vtt
      const capRes = await fetch(`${base}/api/media/videos/${videoId}/captions?ticket=${encodeURIComponent(ticket)}`);
      assert.equal(capRes.status, 200);
      assert.match(capRes.headers.get('content-type') ?? '', /^text\/vtt/);
      assert.match(await capRes.text(), /^WEBVTT/);

      // 5. Delete cleans up both MP4 and VTT
      assert.equal(deleteVideoAsset(videoId), true);
      assert.equal(getVideoAsset(videoId), null);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }),
);

test('firestore.rules aligns with platform_storage video paths and videoCompletionPercent', () => {
  const rules = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /\/api\/media\/videos\/vid_/);
  assert.match(rules, /platform_storage/);
  assert.match(rules, /firebase_storage/);
  assert.match(rules, /videoCompletionPercent/);
});
