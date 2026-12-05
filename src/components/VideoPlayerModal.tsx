import React, { useEffect, useRef, useState } from 'react';
import type { VideoJob } from '../../shared/types';
import { formatIdr } from '../../shared/models';
import {
  Check,
  Copy,
  Download,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface VideoPlayerModalProps {
  job: VideoJob | null;
  onClose: () => void;
}

const PANEL_PALETTES = [
  ['#0f172a', '#06b6d4'],
  ['#1e1b4b', '#ef4444'],
  ['#082f49', '#38bdf8'],
  ['#1e1b4b', '#a855f7'],
  ['#064e3b', '#10b981'],
  ['#172554', '#22d3ee'],
  ['#1f2937', '#f59e0b'],
  ['#2e1065', '#c084fc'],
  ['#0f172a', '#34d399'],
  ['#450a0a', '#fbbf24'],
  ['#0c4a6e', '#60a5fa'],
  ['#064e3b', '#facc15'],
];

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({ job, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [viewMode, setViewMode] = useState<'mp4' | 'canvas'>('mp4');
  const [copiedKey, setCopiedKey] = useState<'canvas1' | 'canvas2' | null>(null);

  const handleCopyText = (key: 'canvas1' | 'canvas2', text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1600);
  };

  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(true);
  const lastSpokenPanelRef = useRef(-1);

  const duration = job?.durationSec || 10;

  useEffect(() => {
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setIsPlaying(true);
    isPlayingRef.current = true;
    lastSpokenPanelRef.current = -1;
    setViewMode(job?.videoUrl ? 'mp4' : 'canvas');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && job) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [job?.id, job, onClose]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (!isPlaying && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [isPlaying]);

  // Draw a single frame at `timeSec` onto the 9:16 canvas (540x960)
  const renderFrame = (ctx: CanvasRenderingContext2D, activeJob: VideoJob, timeSec: number) => {
    const W = 540;
    const H = 960;
    const panels = activeJob.storyboard;
    const panelCount = Math.max(1, panels.length);
    const panelDur = duration / panelCount;
    const panelIdx = Math.min(panelCount - 1, Math.floor((timeSec / duration) * panelCount));
    const localProgress = Math.min(1, Math.max(0, (timeSec - panelIdx * panelDur) / panelDur));
    const panel = panels[panelIdx];
    const [bgColor, accent] = PANEL_PALETTES[panelIdx % PANEL_PALETTES.length];

    // Background Gradient
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, bgColor);
    grad.addColorStop(0.55, '#090d1a');
    grad.addColorStop(1, '#030712');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle animated grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 45) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }

    // Glowing radial spotlight behind product hero
    const glow = ctx.createRadialGradient(
      W / 2,
      H * 0.42,
      20,
      W / 2,
      H * 0.42,
      260 + Math.sin(timeSec * 4) * 25
    );
    glow.addColorStop(0, accent + '66');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Camera motion scale + pan simulation per panel
    ctx.save();
    const zoom = 1 + localProgress * 0.08 + (panelIdx % 2 === 0 ? 0.02 : 0);
    const panX = Math.sin(panelIdx * 1.4 + localProgress * 2) * 10;
    ctx.translate(W / 2 + panX, H * 0.42);
    ctx.scale(zoom, zoom);

    // Split screen effect on Panel 6 (Before/After)
    if (panelIdx === 5) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.fillRect(-190, -170, 185, 320);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fillRect(5, -170, 185, 320);
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('BEFORE', -98, -135);
      ctx.fillStyle = '#6ee7b7';
      ctx.fillText('AFTER', 98, -135);
    }

    // Stylized 3D-like Product Card / Mockup Showcase
    ctx.fillStyle = '#111827';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-145, -145, 290, 290, 32);
    ctx.fill();
    ctx.stroke();

    // Inner product emblem & dynamic waves
    ctx.fillStyle = accent + '30';
    ctx.beginPath();
    ctx.arc(0, -25, 78, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    const words = activeJob.productName.split(' ');
    const line1 = words.slice(0, 2).join(' ');
    const line2 = words.slice(2, 5).join(' ');
    ctx.fillText(line1, 0, -24);
    if (line2) {
      ctx.font = '600 18px sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(line2, 0, 6);
    }

    // Price / Promo Pill inside showcase
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(-95, 48, 190, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#030712';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(formatIdr(activeJob.priceIdr), 0, 77);

    // Panel Camera Badge
    ctx.fillStyle = 'rgba(15,23,42,0.88)';
    ctx.beginPath();
    ctx.roundRect(-125, -130, 250, 32, 12);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(`PANEL ${panelIdx + 1}/12 · ${panel?.camera ?? 'Studio'}`, 0, -109);

    ctx.restore();

    // Top Platform + AI Flow Badge
    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
    ctx.beginPath();
    ctx.roundRect(22, 24, W - 44, 54, 14);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 15px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`GOOGLE FLOW 10s · ${activeJob.targetPlatform.toUpperCase()}`, 38, 48);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px monospace';
    ctx.fillText(`Cycle #${activeJob.cycleNumber} · ${activeJob.flowAccountUsed ?? 'Pool'}`, 38, 68);

    // Top Progress Bar (12 segments)
    const segGap = 4;
    const segW = (W - 44 - segGap * (panelCount - 1)) / panelCount;
    for (let i = 0; i < panelCount; i++) {
      const sx = 22 + i * (segW + segGap);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(sx, 88, segW, 4);
      if (i < panelIdx) {
        ctx.fillStyle = accent;
        ctx.fillRect(sx, 88, segW, 4);
      } else if (i === panelIdx) {
        ctx.fillStyle = accent;
        ctx.fillRect(sx, 88, segW * localProgress, 4);
      }
    }

    // Visual Prompt Description Pill (mid-lower)
    if (panel) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.beginPath();
      ctx.roundRect(28, 635, W - 56, 66, 14);
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      const promptShort =
        panel.visualPrompt.length > 58
          ? panel.visualPrompt.slice(0, 58) + '...'
          : panel.visualPrompt;
      ctx.fillText(promptShort, W / 2, 665);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'italic 13px sans-serif';
      ctx.fillText(`VO: "${panel.dialogue}"`, W / 2, 688);
    }

    // Bold TikTok / Shopee Kinetic Line-by-Line Subtitle
    if (panel) {
      const bounce = Math.sin(localProgress * Math.PI) * 5;
      ctx.save();
      ctx.translate(W / 2, 745 - bounce);
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 7;
      ctx.font = '900 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(panel.subtitleLine, 0, 0);
      ctx.fillText(panel.subtitleLine, 0, 0);
      ctx.restore();
    }

    // Keranjang Kuning / Affiliate CTA Overlay (Bottom Left - Clean vector tag, no emoji)
    ctx.fillStyle = 'rgba(250, 204, 21, 0.96)';
    ctx.beginPath();
    ctx.roundRect(24, 830, 325, 58, 10);
    ctx.fill();
    ctx.fillStyle = '#141413';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Cek Keranjang Kuning : Diskon ${activeJob.commissionPercent}%`, 38, 856);
    ctx.font = '13px sans-serif';
    ctx.fillText(`${activeJob.productName.slice(0, 34)}`, 38, 876);

    // Caption & Time Footer
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '13px sans-serif';
    ctx.fillText(activeJob.hashtags.slice(0, 4).join(' '), 24, 922);
    ctx.textAlign = 'right';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`${timeSec.toFixed(1)}s / ${duration.toFixed(1)}s`, W - 24, 922);
  };

  // Main Playback Loop
  useEffect(() => {
    if (!job || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      if (isPlayingRef.current) {
        let next = currentTimeRef.current + dt;
        if (next >= duration) {
          next = 0;
          lastSpokenPanelRef.current = -1;
        }
        currentTimeRef.current = next;
        setCurrentTime(next);

        // Optional Web Speech Indonesian Narration per panel
        if (voiceEnabled && job.storyboard.length > 0 && 'speechSynthesis' in window) {
          const panelIdx = Math.min(
            job.storyboard.length - 1,
            Math.floor((next / duration) * job.storyboard.length)
          );
          if (panelIdx !== lastSpokenPanelRef.current) {
            lastSpokenPanelRef.current = panelIdx;
            const text = job.storyboard[panelIdx]?.dialogue;
            if (text && panelIdx % 2 === 0) {
              const utter = new SpeechSynthesisUtterance(text);
              utter.lang = 'id-ID';
              utter.rate = 1.25;
              window.speechSynthesis.speak(utter);
            }
          }
        }
      }

      renderFrame(ctx, job, currentTimeRef.current);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [job, duration, voiceEnabled]);

  const handleDownloadWebm = async () => {
    if (!job || !canvasRef.current || isExporting) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setIsExporting(true);
    setExportProgress(0);
    setIsPlaying(false);

    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const finished = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });

      recorder.start();

      // Render exact 10s at 30fps cleanly into stream
      const fps = 30;
      const totalFrames = duration * fps;
      for (let f = 0; f <= totalFrames; f++) {
        const t = f / fps;
        renderFrame(ctx, job, t);
        setExportProgress(Math.round((f / totalFrames) * 100));
        await new Promise((r) => setTimeout(r, 1000 / fps));
      }

      recorder.stop();
      const blob = await finished;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kantor-ai-video-${job.cycleNumber}-${job.targetPlatform}.webm`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
      setExportProgress(0);
      setIsPlaying(true);
    }
  };

  if (!job) return null;

  const activePanelIdx = Math.min(
    Math.max(0, job.storyboard.length - 1),
    Math.floor((currentTime / duration) * Math.max(1, job.storyboard.length))
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pemutar Video #${job.cycleNumber}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="relative flex w-full max-w-4xl flex-col lg:flex-row overflow-hidden rounded-lg border border-[#e2ddd3] bg-white shadow-xl dark:border-[#2d2a26] dark:bg-[#191816] max-h-[92vh]">
        <button
          type="button"
          aria-label="Tutup pemutar video"
          onClick={onClose}
          className="absolute top-3 right-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Left: 9:16 Vertical Video Stage */}
        <div className="flex flex-col items-center justify-center bg-[#f6f4ef] dark:bg-[#111110] p-5 lg:w-[370px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#e2ddd3] dark:border-[#2d2a26]">
          {job.videoUrl && (
            <div className="mb-2.5 flex items-center gap-1 rounded-md border border-[#e2ddd3] bg-white p-0.5 text-xs dark:border-[#2d2a26] dark:bg-[#191816]">
              <button
                type="button"
                onClick={() => setViewMode('mp4')}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  viewMode === 'mp4'
                    ? 'bg-[#d94e28] text-white'
                    : 'text-[#57544e] dark:text-[#a39e94]'
                }`}
              >
                MP4 Asli
              </button>
              <button
                type="button"
                onClick={() => setViewMode('canvas')}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  viewMode === 'canvas'
                    ? 'bg-[#d94e28] text-white'
                    : 'text-[#57544e] dark:text-[#a39e94]'
                }`}
              >
                Preview Storyboard
              </button>
            </div>
          )}

          <div className="relative overflow-hidden rounded-lg border border-[#e2ddd3] dark:border-[#2d2a26] w-[265px] h-[471px] sm:w-[290px] sm:h-[515px] bg-black">
            {job.videoUrl && viewMode === 'mp4' ? (
              <video
                src={job.videoUrl}
                controls
                playsInline
                autoPlay
                loop
                className="h-full w-full object-contain bg-black"
              />
            ) : (
              <canvas
                ref={canvasRef}
                width={540}
                height={960}
                className="h-full w-full object-contain"
              />
            )}
          </div>

          {job.videoUrl && viewMode === 'mp4' ? (
            <div className="mt-3 flex w-full max-w-[290px] items-center justify-between gap-2">
              <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400 truncate">
                {job.videoProviderUsed || 'MP4 Terrender'}
              </span>
              <a
                href={job.videoUrl}
                download={`kantor-ai-${job.cycleNumber}-tiktok.mp4`}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Unduh .mp4
              </a>
            </div>
          ) : (
            <div className="mt-3 w-full max-w-[290px] space-y-2.5">
              <label className="sr-only" htmlFor="video-scrubber">
                Posisi waktu video
              </label>
              <input
                id="video-scrubber"
                type="range"
                min={0}
                max={duration}
                step={0.05}
                value={currentTime}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  currentTimeRef.current = v;
                  setCurrentTime(v);
                }}
                className="w-full accent-[#d94e28]"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
                  >
                    {isPlaying ? (
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {isPlaying ? 'Jeda' : 'Putar'}
                  </button>
                  <button
                    type="button"
                    aria-label="Ulangi dari awal"
                    onClick={() => {
                      currentTimeRef.current = 0;
                      setCurrentTime(0);
                      lastSpokenPanelRef.current = -1;
                      setIsPlaying(true);
                    }}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={voiceEnabled ? 'Matikan suara narasi' : 'Aktifkan suara narasi'}
                    onClick={() => setVoiceEnabled((v) => !v)}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-md border transition ${
                      voiceEnabled
                        ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#d94e28]'
                        : 'border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
                    }`}
                  >
                    {voiceEnabled ? (
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDownloadWebm()}
                  disabled={isExporting}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {isExporting ? `Render ${exportProgress}%` : 'Unduh .webm'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: Video Metadata + Synced 12-Panel Timeline */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="text-[#d94e28]">
                Video #{job.cycleNumber} · {job.durationSec} detik · {job.targetPlatform.toUpperCase()}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] ${
                  job.videoUrl
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[#efece5] text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]'
                }`}
              >
                {job.videoUrl ? 'MP4 Nyata' : 'Simulasi Canvas'}
              </span>
              {job.uploadPublishId && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                  TikTok: {job.uploadRemoteStatus} ({job.uploadPublishId})
                </span>
              )}
            </div>
            <h2 className="mt-1 text-lg font-semibold text-[#141413] dark:text-[#f4f2ed] pr-10">
              {job.productName}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-[#57544e] dark:text-[#a39e94] font-mono tabular-nums">
              <span className="text-[#141413] dark:text-[#f4f2ed]">
                {formatIdr(job.priceIdr)} ({job.commissionPercent}% komisi)
              </span>
              <span>·</span>
              <span>{job.flowAccountUsed ?? 'N/A'}</span>
              <span>·</span>
              <span>{job.uploadAccountUsed ?? 'N/A'}</span>
            </div>
          </div>

          {(job.promptCanvas1 || job.caption) && (
            <div className="space-y-3">
              {job.promptCanvas1 && (
                <div className="rounded-lg border border-[#e2ddd3] bg-[#f6f4ef] p-3.5 text-xs space-y-2 dark:border-[#2d2a26] dark:bg-[#111110]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#d94e28]">
                      Canvas 1 · Prompt Video Anti-Grid ({job.skillUsed || '10s'})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('canvas1', job.promptCanvas1 || '')}
                      className="inline-flex items-center gap-1 rounded bg-[#141413] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110]"
                    >
                      {copiedKey === 'canvas1' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedKey === 'canvas1' ? 'Tersalin' : 'Copy'}
                    </button>
                  </div>
                  <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-[#141413] dark:text-[#f4f2ed]">
                    {job.promptCanvas1}
                  </pre>
                </div>
              )}

              {job.caption && (
                <div className="rounded-lg border border-[#e2ddd3] bg-[#f6f4ef] p-3.5 text-xs space-y-1.5 dark:border-[#2d2a26] dark:bg-[#111110]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[#57544e] dark:text-[#a39e94]">
                      Canvas 2 · Judul, Caption & Hashtag ({job.hashtags.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          'canvas2',
                          job.captionCanvas2 ||
                            `${job.videoTitle ? job.videoTitle + '\n\n' : ''}${job.caption}\n\n${job.hashtags.join(' ')}`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded bg-[#141413] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110]"
                    >
                      {copiedKey === 'canvas2' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedKey === 'canvas2' ? 'Tersalin' : 'Copy'}
                    </button>
                  </div>
                  {job.videoTitle && (
                    <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{job.videoTitle}</div>
                  )}
                  <p className="text-[#141413] dark:text-[#f4f2ed]">{job.caption}</p>
                  <div className="text-[#57544e] dark:text-[#a39e94] font-mono">
                    {job.hashtags.join(' ')}
                  </div>
                  {job.yellowBasketDetail && (
                    <div className="pt-1 text-[11px] font-mono text-amber-700 dark:text-amber-300">
                      Keranjang Kuning: {job.yellowBasketDetail}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <div className="text-xs font-semibold text-[#57544e] dark:text-[#a39e94] mb-2.5">
              12 Panel Storyboard (klik panel untuk melompat ke detik terkait)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {job.storyboard.map((p, idx) => {
                const isCurrent = idx === activePanelIdx;
                return (
                  <button
                    key={p.panel}
                    type="button"
                    onClick={() => {
                      const targetTime = (idx / Math.max(1, job.storyboard.length)) * duration + 0.05;
                      currentTimeRef.current = targetTime;
                      setCurrentTime(targetTime);
                    }}
                    className={`text-left rounded-md border p-3 transition ${
                      isCurrent
                        ? 'border-[#d94e28] bg-[#d94e28]/10'
                        : 'border-[#e2ddd3] bg-white hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#111110] dark:hover:border-[#4b463f]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-mono text-[#57544e] dark:text-[#a39e94]">
                      <span className={isCurrent ? 'text-[#d94e28] font-semibold' : ''}>
                        Panel {p.panel}
                      </span>
                      <span>{p.timeRange}</span>
                    </div>
                    <div className="mt-1 text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      "{p.subtitleLine}"
                    </div>
                    <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94] line-clamp-2">
                      {p.visualPrompt}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
