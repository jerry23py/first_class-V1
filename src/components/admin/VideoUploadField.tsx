import { useEffect, useState } from 'react';
import { Check, Captions, Link2, Upload, Video } from 'lucide-react';
import { isPlatformVideoPath } from '../../domain/engine.ts';
import {
  fetchMediaStorageStatus,
  formatFileSize,
  listUploadedVideos,
  uploadCurriculumVideo,
  uploadVideoCaptions,
  type MediaStorageStatus,
  type VideoLibraryItem,
} from '../../services/mediaService.ts';

interface VideoUploadFieldProps {
  resourceUrl: string;
  videoTitle: string;
  onChangeUrl: (nextUrl: string) => void;
  disabled?: boolean;
}

const SUPPORTED_EXT_LABEL = 'MP4, M4V, WebM, MOV, or OGG';

export function VideoUploadField({
  resourceUrl,
  videoTitle,
  onChangeUrl,
  disabled = false,
}: VideoUploadFieldProps) {
  const isPlatformAsset = isPlatformVideoPath(resourceUrl);
  const [sourceMode, setSourceMode] = useState<'upload' | 'external'>(
    resourceUrl && !isPlatformAsset ? 'external' : 'upload',
  );
  const [status, setStatus] = useState<MediaStorageStatus | null>(null);
  const [library, setLibrary] = useState<VideoLibraryItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [captionUploading, setCaptionUploading] = useState(false);
  const [captionLabel, setCaptionLabel] = useState('English');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const activeVideoId = isPlatformAsset
    ? resourceUrl.trim().split('/').pop() ?? null
    : null;
  const activeAsset = activeVideoId
    ? library.find((v) => v.videoId === activeVideoId) ?? null
    : null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [st, videos] = await Promise.all([
          fetchMediaStorageStatus(),
          listUploadedVideos(),
        ]);
        if (cancelled) return;
        setStatus(st);
        setLibrary(videos);
      } catch {
        // Non-fatal; upload errors surface cleanly on action
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const maxBytes = (status?.maxUploadMb ?? 150) * 1024 * 1024;
    if (file.size > maxBytes) {
      setErrorMsg(`File is ${formatFileSize(file.size)}. Maximum allowed size is ${status?.maxUploadMb ?? 150} MB.`);
      return;
    }

    setUploading(true);
    setUploadPercent(0);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const uploaded = await uploadCurriculumVideo({
        file,
        title: videoTitle || file.name,
        onProgress: setUploadPercent,
      });
      onChangeUrl(uploaded.resourceUrl);
      setLibrary((prev) => [
        {
          videoId: uploaded.videoId,
          title: uploaded.title,
          originalFilename: uploaded.originalFilename,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          hasCaptions: false,
          captionLabel: null,
          storageBackend: uploaded.storageBackend,
          resourceUrl: uploaded.resourceUrl,
          uploadedByEmail: '',
          createdAt: new Date().toISOString(),
        },
        ...prev.filter((v) => v.videoId !== uploaded.videoId),
      ]);
      setNoticeMsg(`Uploaded "${uploaded.originalFilename}" (${formatFileSize(uploaded.sizeBytes)}). Save the block to link it.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleCaptionsFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeVideoId) return;

    if (!file.name.toLowerCase().endsWith('.vtt')) {
      setErrorMsg('Captions file must use the WebVTT (.vtt) format.');
      return;
    }

    setCaptionUploading(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await uploadVideoCaptions({
        videoId: activeVideoId,
        file,
        label: captionLabel,
      });
      setLibrary((prev) =>
        prev.map((item) =>
          item.videoId === activeVideoId
            ? { ...item, hasCaptions: true, captionLabel: res.captionLabel }
            : item,
        ),
      );
      setNoticeMsg(`Attached captions (${res.captionLabel}) to this video.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload captions.');
    } finally {
      setCaptionUploading(false);
    }
  };

  return (
    <div className="rounded-md border border-[var(--fc-border)] bg-[var(--fc-canvas)] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--fc-ink)]">Video Source</span>
        <div className="inline-flex rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSourceMode('upload')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              sourceMode === 'upload'
                ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] font-medium'
                : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
            }`}
          >
            <Upload className="w-3 h-3" aria-hidden="true" />
            Upload video
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('external')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer transition-colors ${
              sourceMode === 'external'
                ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] font-medium'
                : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface-muted)]'
            }`}
          >
            <Link2 className="w-3 h-3" aria-hidden="true" />
            External URL
          </button>
        </div>
      </div>

      {sourceMode === 'upload' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--fc-accent)] bg-[var(--fc-surface)] text-[var(--fc-accent-text)] hover:bg-[var(--fc-surface-tint)] transition-colors ${
                uploading || disabled ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              {uploading ? `Uploading ${uploadPercent}%...` : activeVideoId ? 'Replace video file' : 'Choose video file'}
              <input
                type="file"
                accept="video/mp4,video/webm,video/ogg,video/quicktime,.mp4,.m4v,.webm,.mov,.ogg"
                onChange={(e) => void handleVideoFileChange(e)}
                disabled={uploading || disabled}
                className="sr-only"
              />
            </label>
            <span className="text-[11px] text-[var(--fc-ink-muted)]">
              {SUPPORTED_EXT_LABEL} · max {status?.maxUploadMb ?? 150} MB
            </span>
          </div>

          {uploading ? (
            <div className="space-y-1">
              <div className="w-full h-2 rounded-full bg-[#DCE1E7] overflow-hidden">
                <div
                  className="h-full bg-[var(--fc-accent)] transition-all duration-150"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
              <p className="text-[11px] text-[var(--fc-ink-secondary)] tabular-nums">Uploading video: {uploadPercent}%</p>
            </div>
          ) : null}

          {activeVideoId ? (
            <div className="rounded border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] p-3 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-[var(--fc-forest-ink)] flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {activeAsset?.originalFilename ?? activeVideoId}
                    </span>
                  </p>
                  <p className="text-[11px] text-[var(--fc-forest-ink)]/80 mt-0.5 font-mono truncate">
                    {resourceUrl}
                    {activeAsset ? ` · ${formatFileSize(activeAsset.sizeBytes)} · ${activeAsset.mimeType}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeUrl('')}
                  className="text-[11px] font-medium text-[var(--fc-danger-ink)] hover:underline cursor-pointer"
                >
                  Unlink
                </button>
              </div>

              {/* Optional WebVTT Captions */}
              <div className="pt-2 border-t border-[var(--fc-forest-border)] flex flex-wrap items-center gap-2.5">
                <Captions className="w-3.5 h-3.5 text-[var(--fc-forest-ink)] shrink-0" aria-hidden="true" />
                <input
                  type="text"
                  value={captionLabel}
                  onChange={(e) => setCaptionLabel(e.target.value)}
                  maxLength={48}
                  placeholder="Language (e.g. English)"
                  className="w-32 px-2 py-1 text-[11px] border border-[var(--fc-forest-border)] rounded bg-[var(--fc-surface)] text-[var(--fc-ink)]"
                />
                <label
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border border-[#166534] bg-[var(--fc-surface)] text-[var(--fc-forest-ink)] hover:bg-[#DCFCE7] ${
                    captionUploading || disabled ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  {captionUploading
                    ? 'Uploading...'
                    : activeAsset?.hasCaptions
                      ? `Replace captions (${activeAsset.captionLabel ?? 'WebVTT'})`
                      : 'Attach captions (.vtt)'}
                  <input
                    type="file"
                    accept=".vtt,text/vtt"
                    onChange={(e) => void handleCaptionsFileChange(e)}
                    disabled={captionUploading || disabled}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {library.length > 0 && !activeVideoId ? (
            <div className="space-y-1">
              <label className="block text-[11px] text-[var(--fc-ink-muted)]">
                Or select a previously uploaded video
              </label>
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) onChangeUrl(e.target.value);
                }}
                className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
              >
                <option value="">Select uploaded video...</option>
                {library.map((v) => (
                  <option key={v.videoId} value={v.resourceUrl}>
                    {v.title} ({v.originalFilename} · {formatFileSize(v.sizeBytes)})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <p className="text-[11px] text-[var(--fc-ink-muted)] leading-relaxed">
            {status?.firebaseStorageNote ??
              'Uploaded videos are stored in the authenticated FIRST CLASS server media store and delivered via short-lived HTTP 206 byte-range streaming tickets.'}
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[var(--fc-ink-secondary)]">
            Approved external video URL (https://)
          </label>
          <input
            type="url"
            value={isPlatformAsset ? '' : resourceUrl}
            onChange={(e) => onChangeUrl(e.target.value)}
            placeholder="https://... (YouTube, Vimeo, Firebase Storage, or direct .mp4/.webm)"
            className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
          />
          <p className="text-[11px] text-[var(--fc-ink-muted)]">
            External links play inside the lesson interface. Uploaded videos additionally enforce cohort enrolment and release checks on every stream request.
          </p>
        </div>
      )}

      {errorMsg ? (
        <p className="text-xs text-[var(--fc-danger-ink)]" role="alert">{errorMsg}</p>
      ) : null}
      {noticeMsg ? (
        <p className="text-xs text-[var(--fc-forest-ink)]" role="status">{noticeMsg}</p>
      ) : null}
    </div>
  );
}
