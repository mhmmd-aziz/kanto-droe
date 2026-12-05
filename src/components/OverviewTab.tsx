import React, { useEffect, useState } from 'react';
import type {
  OfficeRuntimeState,
  ProductSeed,
  ProductSkillType,
  VideoJob,
  WorkerNodeId,
} from '../../shared/types';
import { formatIdr } from '../../shared/models';
import { apiRequest } from '../lib/api';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Loader2,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings2,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
} from 'lucide-react';

interface OverviewTabProps {
  state: OfficeRuntimeState;
  onGoToTab: (tab: 'mulai' | 'koneksi' | 'obrolan' | 'lainnya') => void;
  onInspectJob: (job: VideoJob) => void;
  onPlayVideo: (job: VideoJob) => void;
  onChatWithWorker: (workerId: WorkerNodeId) => void;
}

interface ReadinessLite {
  hasGeminiKey: boolean;
  hasTiktokToken: boolean;
  sharedBrowserProfile: boolean;
  sharedStatus: {
    flowLoggedIn: boolean;
    tiktokLoggedIn: boolean;
    isOpen: boolean;
    isLocked: boolean;
  };
  flowProfiles: Array<{ id: string; hasSession: boolean; flowLoggedIn?: boolean; hasApiKey: boolean }>;
  tiktokProfiles: Array<{ id: string; hasSession: boolean; tiktokLoggedIn?: boolean; hasToken: boolean }>;
}

const RESEARCH_NICHES: Array<{ id: string; label: string }> = [
  { id: '', label: 'Semua Lagi Laris' },
  { id: 'furniture rumah minimalis estetik', label: 'Furniture & Rumah' },
  { id: 'alat dapur praktis viral', label: 'Alat Dapur' },
  { id: 'skincare kecantikan viral', label: 'Skincare & Beauty' },
  { id: 'aksesoris hp gadget unik', label: 'Gadget & HP' },
];

function formatUserFriendlyNote(raw: string, isSimpleMode: boolean): string {
  const noAnsi = raw.replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim();
  if (!isSimpleMode) return noAnsi;
  if (/"videoFilePath":\s*null|"videoAssetId":/i.test(noAnsi)) {
    return 'Video AI belum selesai terunduh dari Google Flow. Silakan klik Mulai Otomatis lagi.';
  }
  if (/call log:|waiting for locator|subtree intercepts pointer events/i.test(noAnsi)) {
    return 'Halaman Google Flow/TikTok tertutup popup atau belum siap. Silakan klik Mulai Otomatis lagi atau cek Login Akun.';
  }
  if (noAnsi.includes('insufficient_credits') || noAnsi.includes('poin tidak cukup')) {
    return 'Poin akun pembuat video habis dan sedang digilir ke akun cadangan.';
  }
  const clean = noAnsi.split(/Call log:/i)[0].trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  state,
  onGoToTab,
  onInspectJob,
  onPlayVideo,
  onChatWithWorker,
}) => {
  const isSimpleMode = (state.config.uiExperienceMode ?? 'simple') !== 'pro';

  const [sourceMode, setSourceMode] = useState<'auto_research' | 'custom_product'>('auto_research');
  const [selectedNiche, setSelectedNiche] = useState('');
  const [batchCount, setBatchCount] = useState<number>(1);

  const [prodName, setProdName] = useState('');
  const [prodPrice, setProdPrice] = useState(99000);
  const [prodPoints, setProdPoints] = useState('');
  const [prodUrl, setProdUrl] = useState('');
  const [dimensionsCm, setDimensionsCm] = useState('');
  const [tiktokQuery, setTiktokQuery] = useState('');
  const [skillType, setSkillType] = useState<ProductSkillType>(
    state.config.preferredSkillType ?? 'auto'
  );
  const [productImg, setProductImg] = useState<{ filePath: string; publicUrl: string } | null>(null);
  const [uploadingAsset, setUploadingAsset] = useState<'model' | 'product' | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [modelDesc, setModelDesc] = useState(state.config.defaultModelDescription ?? '');
  const [runningSingle, setRunningSingle] = useState(false);

  const [researching, setResearching] = useState(false);
  const [researchFeedback, setResearchFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [readiness, setReadiness] = useState<ReadinessLite | null>(null);
  const [loginFeedback, setLoginFeedback] = useState<string | null>(null);
  const [loggingOutKind, setLoggingOutKind] = useState<'flow' | 'tiktok' | null>(null);
  const [storageStats, setStorageStats] = useState<{
    mp4Count: number;
    pngCount: number;
    totalBytes: number;
    maxSavedUploadedVideos: number;
  } | null>(null);
  const [pruningStorage, setPruningStorage] = useState(false);
  const [storageFeedback, setStorageFeedback] = useState<string | null>(null);

  useEffect(() => {
    setModelDesc(state.config.defaultModelDescription ?? '');
  }, [state.config.defaultModelDescription]);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{
      ok: boolean;
      mp4Count: number;
      pngCount: number;
      totalBytes: number;
      maxSavedUploadedVideos: number;
    }>('/api/videos/storage')
      .then((res) => {
        if (!cancelled) {
          setStorageStats({
            mp4Count: res.mp4Count,
            pngCount: res.pngCount,
            totalBytes: res.totalBytes,
            maxSavedUploadedVideos: res.maxSavedUploadedVideos,
          });
        }
      })
      .catch(() => {
        // ignore transient errors
      });
    return () => {
      cancelled = true;
    };
  }, [state.jobs.length, state.metrics.videosCompleted, state.config.maxSavedUploadedVideos]);

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      reader.readAsDataURL(file);
    });

  const handleUploadAsset = async (kind: 'model' | 'product', file?: File) => {
    if (!file) return;
    setAssetError(null);
    setUploadingAsset(kind);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiRequest<{ ok: boolean; filePath: string; publicUrl: string }>(
        '/api/assets/upload',
        {
          method: 'POST',
          body: JSON.stringify({
            kind,
            fileName: file.name,
            dataUrl,
            setAsDefaultModel: kind === 'model',
          }),
        }
      );
      if (kind === 'product') {
        setProductImg({ filePath: res.filePath, publicUrl: res.publicUrl });
      }
    } catch (err) {
      setAssetError(err instanceof Error ? err.message : 'Gagal mengunggah gambar.');
    } finally {
      setUploadingAsset(null);
    }
  };

  const loadReadiness = () => {
    void apiRequest<ReadinessLite>('/api/readiness').then(setReadiness).catch(() => {});
  };

  useEffect(() => {
    loadReadiness();
  }, [state.config, state.flowAccounts.length, state.mcpServers, state.jobs.length]);

  const handleQuickLogin = async (kind: 'both' | 'flow' | 'tiktok' = 'both') => {
    setLoginFeedback(null);
    try {
      const res = await apiRequest<{ browserName: string }>('/api/browser/login', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId: kind === 'tiktok' ? 'tt-acc-1' : 'flow-01' }),
      });
      setLoginFeedback(
        kind === 'flow'
          ? `${res.browserName} terbuka langsung ke halaman Google Flow. Login dulu di sana, lalu TUTUP Chrome itu supaya tersimpan.`
          : kind === 'tiktok'
          ? `${res.browserName} terbuka langsung ke halaman Login TikTok. Login dulu di sana, lalu TUTUP Chrome itu supaya tersimpan.`
          : `${res.browserName} terbuka dengan 2 tab (Google Flow & TikTok). Login dulu di sana, lalu TUTUP Chrome itu supaya sistem langsung siap.`
      );
      loadReadiness();
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal membuka Chrome login.');
    }
  };

  const handleQuickLogoutAndReopen = async (kind: 'flow' | 'tiktok') => {
    setLoggingOutKind(kind);
    setLoginFeedback(null);
    try {
      const res = await apiRequest<{ launched?: { browserName?: string } }>('/api/browser/logout', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId: 'flow-01', reopenLogin: true }),
      });
      const bName = res.launched?.browserName || 'Chrome Studio';
      setLoginFeedback(
        kind === 'flow'
          ? `Akun Google Flow lama sudah keluar dan ${bName} langsung terbuka ke halaman Flow untuk login ulang!`
          : `Akun TikTok lama sudah keluar dan ${bName} langsung terbuka ke halaman TikTok untuk login ulang!`
      );
      loadReadiness();
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal logout akun.');
    } finally {
      setLoggingOutKind(null);
    }
  };

  const handleRunRealResearch = async () => {
    if (researching) return;
    setResearching(true);
    setResearchFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sourceSummary?: string;
        products?: ProductSeed[];
        message?: string;
      }>('/api/research/tiktok-real', {
        method: 'POST',
        body: JSON.stringify({ niche: selectedNiche }),
      });
      setResearchFeedback({
        type: 'success',
        text: `Berhasil menemukan ${res.products?.length ?? 0} produk asli dari ${res.sourceSummary || 'TikTok'}.`,
      });
    } catch (err) {
      setResearchFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Riset TikTok gagal.',
      });
    } finally {
      setResearching(false);
    }
  };

  const handleSetPublishMode = async (mode: 'draft' | 'publish') => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ tiktokPublishMode: mode }),
    });
    const activeTiktokAccs = state.uploadAccounts.filter((a) => a.platform === 'tiktok');
    await Promise.all(
      activeTiktokAccs.map((acc) =>
        apiRequest(`/api/upload-accounts/${acc.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ publishMode: mode }),
        })
      )
    );
  };

  const handleSetUploadSpeed = async (fast: boolean) => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ fastUploadMode: fast }),
    });
  };

  const handleSetMaxSavedVideos = async (maxKeep: number) => {
    setPruningStorage(true);
    setStorageFeedback(null);
    try {
      const res = await apiRequest<{
        deletedFiles: string[];
        freedBytes: number;
        mp4Count: number;
        pngCount: number;
        totalBytes: number;
        maxSavedUploadedVideos: number;
      }>('/api/videos/prune', {
        method: 'POST',
        body: JSON.stringify({ maxKeep, clearScreenshots: false, keepConfigLimit: false }),
      });
      setStorageStats({
        mp4Count: res.mp4Count,
        pngCount: res.pngCount,
        totalBytes: res.totalBytes,
        maxSavedUploadedVideos: res.maxSavedUploadedVideos,
      });
      const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1);
      const remMb = (res.totalBytes / (1024 * 1024)).toFixed(1);
      const ruleText = maxKeep === 0 ? 'Hapus Langsung' : `Maks ${maxKeep} MP4`;
      setStorageFeedback(
        res.deletedFiles.length > 0
          ? `Aturan diset ke ${ruleText}. Dihapus ${res.deletedFiles.length} file (${freedMb} MB), tersisa ${res.mp4Count} MP4 (${remMb} MB) di disk.`
          : `Aturan diset ke ${ruleText}. Saat ini tersisa ${res.mp4Count} MP4 (${remMb} MB) di disk.`
      );
    } finally {
      setPruningStorage(false);
    }
  };

  const handlePruneVideosNow = async () => {
    setPruningStorage(true);
    setStorageFeedback(null);
    try {
      const res = await apiRequest<{
        deletedFiles: string[];
        freedBytes: number;
        mp4Count: number;
        pngCount: number;
        totalBytes: number;
        maxSavedUploadedVideos: number;
      }>('/api/videos/prune', {
        method: 'POST',
        body: JSON.stringify({ clearScreenshots: true }),
      });
      setStorageStats({
        mp4Count: res.mp4Count,
        pngCount: res.pngCount,
        totalBytes: res.totalBytes,
        maxSavedUploadedVideos: res.maxSavedUploadedVideos,
      });
      const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1);
      const remMb = (res.totalBytes / (1024 * 1024)).toFixed(1);
      setStorageFeedback(
        res.deletedFiles.length > 0
          ? `Dibersihkan ${res.deletedFiles.length} file lama (${freedMb} MB dibebaskan). Tersisa ${res.mp4Count} MP4 (${remMb} MB) sesuai batas Maks ${res.maxSavedUploadedVideos}.`
          : `Sudah rapi: tidak ada file di atas batas Maks ${res.maxSavedUploadedVideos}. Tersisa ${res.mp4Count} MP4 (${remMb} MB) di disk — tekan "Hapus Semua MP4" jika ingin mengosongkan semuanya.`
      );
    } finally {
      setPruningStorage(false);
    }
  };

  const handleClearAllStoredVideos = async () => {
    setPruningStorage(true);
    setStorageFeedback(null);
    try {
      const res = await apiRequest<{
        deletedFiles: string[];
        freedBytes: number;
        mp4Count: number;
        pngCount: number;
        totalBytes: number;
        maxSavedUploadedVideos: number;
      }>('/api/videos/prune', {
        method: 'POST',
        body: JSON.stringify({ maxKeep: 0, clearScreenshots: true, keepConfigLimit: true }),
      });
      setStorageStats({
        mp4Count: res.mp4Count,
        pngCount: res.pngCount,
        totalBytes: res.totalBytes,
        maxSavedUploadedVideos: res.maxSavedUploadedVideos,
      });
      const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1);
      setStorageFeedback(
        res.deletedFiles.length > 0
          ? `Disk dikosongkan: ${res.deletedFiles.length} file dihapus (${freedMb} MB dibebaskan). Sekarang tersisa ${res.mp4Count} MP4 (aturan upload berikutnya tetap Maks ${res.maxSavedUploadedVideos}).`
          : `Disk video lokal sudah kosong (0 MP4).`
      );
    } finally {
      setPruningStorage(false);
    }
  };

  const startAutoWorkflow = async () => {
    if (runningSingle || state.isRunningBatch) return;
    setRunningSingle(true);
    setAssetError(null);
    setResearchFeedback(null);
    try {
      await apiRequest('/api/config', {
        method: 'PATCH',
        body: JSON.stringify({
          autoResearchTikTok: true,
          platformMode: 'tiktok_only',
          preferredSkillType: sourceMode === 'custom_product' ? skillType : 'auto',
          defaultModelDescription: modelDesc.trim() || state.config.defaultModelDescription,
        }),
      });

      if (sourceMode === 'custom_product' && (prodName.trim() || prodUrl.trim() || productImg)) {
        const res = await apiRequest<{ ok: boolean; product: { id: string } }>('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            productName: prodName.trim() || prodUrl.trim() || 'Produk Pilihan',
            priceIdr: Number(prodPrice) || 99000,
            sourcePlatform: 'tiktok',
            skillType,
            dimensionsCm: dimensionsCm.trim() || undefined,
            productUrl: prodUrl.trim() || undefined,
            tiktokProductQuery: tiktokQuery.trim() || undefined,
            productImagePath: productImg?.filePath,
            productImageUrl: productImg?.publicUrl,
            modelImagePath: state.config.defaultModelImagePath || undefined,
            modelImageUrl: state.config.defaultModelImageUrl || undefined,
            researchSource: 'manual',
            sellingPoints: prodPoints
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          }),
        });
        setProdName('');
        setProdPoints('');
        setProdUrl('');
        setDimensionsCm('');
        setTiktokQuery('');
        setProductImg(null);

        if (batchCount <= 1 && res.product?.id) {
          await apiRequest('/api/batch/single', {
            method: 'POST',
            body: JSON.stringify({ productId: res.product.id }),
          });
          return;
        }
      }

      if (batchCount <= 1) {
        await apiRequest('/api/batch/single', { method: 'POST', body: '{}' });
      } else {
        await apiRequest('/api/batch/start', {
          method: 'POST',
          body: JSON.stringify({ count: batchCount }),
        });
      }
    } finally {
      setRunningSingle(false);
    }
  };

  const handleRunSpecificProduct = async (productId: string) => {
    if (runningSingle) return;
    setRunningSingle(true);
    try {
      await apiRequest('/api/batch/single', {
        method: 'POST',
        body: JSON.stringify({ productId }),
      });
    } finally {
      setRunningSingle(false);
    }
  };

  const flowLoginCount = readiness?.flowProfiles.filter((p) => p.hasSession).length ?? 0;
  const tiktokLoginCount = readiness?.tiktokProfiles.filter((p) => p.hasSession).length ?? 0;
  const isRealMode =
    state.config.videoEngine !== 'simulation' || state.config.tiktokUploadEngine !== 'simulation';

  const flowAuthReady =
    state.config.videoEngine === 'google_veo_api'
      ? Boolean(readiness?.hasGeminiKey || readiness?.flowProfiles.some((p) => p.hasApiKey))
      : state.config.videoEngine === 'google_flow_browser'
      ? flowLoginCount > 0
      : true;

  const tiktokAuthReady =
    state.config.tiktokUploadEngine === 'tiktok_open_api'
      ? Boolean(readiness?.hasTiktokToken || readiness?.tiktokProfiles.some((p) => p.hasToken))
      : state.config.tiktokUploadEngine === 'tiktok_studio_browser'
      ? tiktokLoginCount > 0
      : true;

  const bothReady = flowAuthReady && tiktokAuthReady;

  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0] ?? null;
  const completedJobs = state.jobs.filter((j) => j.status === 'completed');
  const realResearchedProducts = state.productCatalog
    .filter((p) => p.researchSource && p.researchSource !== 'sample')
    .sort((a, b) => ((b.tiktokProductId ? 1000 : 0) + b.trendScore) - ((a.tiktokProductId ? 1000 : 0) + a.trendScore));
  const latestReminder = state.reminders.find((r) => !r.dismissed) ?? null;

  const isJobFailed = activeJob?.status === 'failed';
  const failedStageIndex =
    !isJobFailed || !activeJob
      ? -1
      : activeJob.uploadPublishId
      ? 3
      : activeJob.videoFilePath || activeJob.videoUrl || activeJob.currentAgent === 'upload'
      ? 2
      : activeJob.storyboard.length > 0 ||
        activeJob.generationAttempts > 0 ||
        activeJob.currentAgent === 'editor'
      ? 1
      : 0;

  const stageIndex = !activeJob
    ? -1
    : isJobFailed
    ? failedStageIndex
    : activeJob.status === 'queued'
    ? -1
    : activeJob.status === 'analyzing'
    ? 0
    : activeJob.status === 'scripting' ||
      activeJob.status === 'generating_video' ||
      activeJob.status === 'retrying_flow'
    ? 1
    : activeJob.status === 'uploading' || activeJob.status === 'waiting_delay'
    ? 2
    : activeJob.status === 'qa_reset'
    ? 3
    : activeJob.status === 'completed'
    ? 4
    : -1;

  const activeJobPercent = !activeJob
    ? 0
    : typeof activeJob.progressPercent === 'number'
    ? activeJob.progressPercent
    : activeJob.status === 'completed'
    ? 100
    : stageIndex >= 0
    ? Math.min(95, (stageIndex + 1) * 23)
    : 0;
  const batchTotal = state.activeBatchTotal ?? 0;
  const batchProcessed = state.activeBatchProcessed ?? 0;
  const batchPercent = state.batchProgressPercent ?? activeJobPercent;

  const activeStepHint =
    !activeJob && !state.isRunningBatch
      ? ''
      : state.isPaused
      ? 'Sedang dijeda sementara. Klik "Lanjutkan Otomatis" di atas untuk meneruskan.'
      : activeJob?.progressStageLabel
      ? activeJob.progressStageLabel
      : !activeJob || activeJob.status === 'completed' || activeJob.status === 'failed'
      ? state.batchStatusLabel || ''
      : activeJob.status === 'waiting_delay'
      ? `${state.agents.upload.currentTask} (jeda aman sebelum membuka TikTok Studio)`
      : activeJob.currentAgent
      ? state.agents[activeJob.currentAgent]?.currentTask || ''
      : '';

  const stages = [
    '1. Riset TikTok',
    '2. Konsep & Video AI',
    '3. Upload + Keranjang',
    '4. Selesai',
  ];

  const sourceLabel = (src?: ProductSeed['researchSource']) => {
    if (src === 'tiktok_showcase') return 'Etalase TikTok';
    if (src === 'tiktok_marketplace') return 'Marketplace TikTok';
    if (src === 'tiktok_creative_center') return 'TikTok Creative Center';
    if (src === 'tiktok_viral_search') return 'Viral TikTok Asli';
    if (src === 'manual') return 'Pilihan Sendiri';
    return 'Contoh';
  };

  return (
    <div className="space-y-4">
      {/* LANGKAH 1: PERSIAPAN AKUN & FOTO MODEL (SIMPEL & RAMAH PEMULA) */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              1. Persiapan Akun & Foto Model
            </h2>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
              Pastikan akun Google Flow (buat video) & TikTok (upload keranjang kuning) sudah masuk.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleQuickLogin()}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                bothReady
                  ? 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]'
                  : 'bg-[#d94e28] text-white hover:bg-[#bf401e]'
              }`}
            >
              {bothReady ? 'Buka / Ganti Akun Chrome' : 'Masuk Google Flow & TikTok'}
            </button>
            {!isSimpleMode && (
              <button
                type="button"
                onClick={() => onGoToTab('koneksi')}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
              >
                <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                Atur Lanjutan
              </button>
            )}
          </div>
        </div>

        {loginFeedback && (
          <div className="rounded-md border border-[#d94e28] bg-[#f6f4ef] px-3 py-2 text-xs text-[#141413] dark:bg-[#111110] dark:text-[#f4f2ed]">
            {loginFeedback}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110] space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">Video AI (Google Flow)</span>
              {flowAuthReady ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-500" aria-hidden="true" />
              )}
            </div>
            <div className="text-[#57544e] dark:text-[#a39e94]">
              {!isRealMode ? 'Mode Simulasi' : flowAuthReady ? 'Siap membuat video' : 'Belum login akun'}
            </div>
            {isRealMode && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleQuickLogin('flow')}
                  className="rounded border border-[#e2ddd3] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  {flowAuthReady ? 'Buka Flow' : 'Login Flow'}
                </button>
                {flowAuthReady && (
                  <button
                    type="button"
                    disabled={loggingOutKind === 'flow'}
                    onClick={() => void handleQuickLogoutAndReopen('flow')}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                  >
                    <LogOut className="h-2.5 w-2.5" aria-hidden="true" />
                    {loggingOutKind === 'flow' ? 'Keluar...' : 'Logout & Login Ulang'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110] space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">TikTok & Keranjang</span>
              {tiktokAuthReady ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-500" aria-hidden="true" />
              )}
            </div>
            <div className="text-[#57544e] dark:text-[#a39e94]">
              {!isRealMode ? 'Mode Simulasi' : tiktokAuthReady ? 'Siap riset & upload' : 'Belum login akun'}
            </div>
            {isRealMode && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleQuickLogin('tiktok')}
                  className="rounded border border-[#e2ddd3] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  {tiktokAuthReady ? 'Buka TikTok' : 'Login TikTok'}
                </button>
                {tiktokAuthReady && (
                  <button
                    type="button"
                    disabled={loggingOutKind === 'tiktok'}
                    onClick={() => void handleQuickLogoutAndReopen('tiktok')}
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                  >
                    <LogOut className="h-2.5 w-2.5" aria-hidden="true" />
                    {loggingOutKind === 'tiktok' ? 'Keluar...' : 'Logout & Login Ulang'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-2.5 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div className="h-11 w-9 shrink-0 overflow-hidden rounded border border-[#e2ddd3] bg-white dark:border-[#2d2a26] flex items-center justify-center">
              {state.config.defaultModelImageUrl ? (
                <img
                  src={state.config.defaultModelImageUrl}
                  alt="Foto Model Cewek"
                  className="h-full w-full object-cover"
                />
              ) : (
                <UserCheck className="h-4 w-4 text-[#57544e]" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">Foto Model Cewek</div>
              <label
                htmlFor="simple-model-upload"
                className="mt-0.5 inline-block cursor-pointer text-[11px] font-semibold text-[#d94e28] hover:underline"
              >
                {uploadingAsset === 'model' ? 'Mengunggah...' : 'Ganti Foto Model'}
                <input
                  id="simple-model-upload"
                  name="modelImageFile"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleUploadAsset('model', e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* LANGKAH 2: CARA KERJA OTOMATIS (RISET TIKTOK ASLI -> EDIT -> KERANJANG KUNING) */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3.5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div>
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            2. Pilih Produk & Jalankan Otomatis
          </h2>
          <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
            Robot mencari produk laris langsung dari TikTok, memilih skill otomatis, merender video, dan upload dengan keranjang kuning.
          </p>
        </div>

        {/* Source Choice: Full Auto TikTok Research vs Custom Product */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setSourceMode('auto_research')}
            className={`rounded-md border p-3 text-left transition ${
              sourceMode === 'auto_research'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              <Sparkles className="h-3.5 w-3.5 text-[#d94e28]" aria-hidden="true" />
              Otomatis: Riset Produk Laris TikTok
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#57544e] dark:text-[#a39e94]">
              Riset otomatis produk nyata di TikTok yang paling berpotensi laku beserta fotonya.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSourceMode('custom_product')}
            className={`rounded-md border p-3 text-left transition ${
              sourceMode === 'custom_product'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              <ShoppingBag className="h-3.5 w-3.5 text-[#d94e28]" aria-hidden="true" />
              Pakai Produk Pilihan Sendiri
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#57544e] dark:text-[#a39e94]">
              Tempel link produk TikTok atau upload foto produk milik Anda secara langsung.
            </p>
          </button>
        </div>

        {/* Auto Research Controls OR Custom Product Clean Form */}
        {sourceMode === 'auto_research' ? (
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 space-y-2.5 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
                Fokus Kategori Riset TikTok:
              </span>
              <button
                type="button"
                disabled={researching}
                onClick={() => void handleRunRealResearch()}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-[#d94e28] bg-white px-2.5 py-1 text-xs font-semibold text-[#d94e28] hover:bg-[#d94e28] hover:text-white disabled:opacity-50 dark:bg-[#191816] transition"
              >
                {researching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {researching ? 'Sedang Riset TikTok...' : 'Cari Produk Laris Sekarang'}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {RESEARCH_NICHES.map((n) => (
                <button
                  key={n.id || 'all'}
                  type="button"
                  onClick={() => setSelectedNiche(n.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    selectedNiche === n.id
                      ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                      : 'border border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]'
                  }`}
                >
                  {n.label}
                </button>
              ))}
            </div>

            {state.config.lastResearchSummary && !researchFeedback && (
              <div className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
                Riset terakhir: <span className="font-medium text-[#141413] dark:text-[#f4f2ed]">{state.config.lastResearchSummary}</span>
              </div>
            )}

            {researchFeedback && (
              <div
                className={`rounded border px-3 py-2 text-xs ${
                  researchFeedback.type === 'success'
                    ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {researchFeedback.text}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 space-y-3 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="overview-prod-name"
                  className="block text-[11px] font-semibold text-[#141413] dark:text-[#f4f2ed] mb-1"
                >
                  Nama Produk
                </label>
                <input
                  id="overview-prod-name"
                  name="productName"
                  type="text"
                  placeholder="Contoh: Rak Susun Besi 4 Tingkat"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="w-full min-h-[36px] rounded-md border border-[#e2ddd3] bg-white px-3 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                />
              </div>

              <div>
                <label
                  htmlFor="overview-prod-url"
                  className="block text-[11px] font-semibold text-[#141413] dark:text-[#f4f2ed] mb-1"
                >
                  Link Video / Produk TikTok (Opsional)
                </label>
                <input
                  id="overview-prod-url"
                  name="productUrl"
                  type="text"
                  placeholder="https://www.tiktok.com/..."
                  value={prodUrl}
                  onChange={(e) => setProdUrl(e.target.value)}
                  className="w-full min-h-[36px] rounded-md border border-[#e2ddd3] bg-white px-3 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div className="flex items-center gap-2.5 rounded-md border border-[#e2ddd3] bg-white p-2 dark:border-[#2d2a26] dark:bg-[#191816]">
                <div className="h-11 w-9 shrink-0 overflow-hidden rounded border border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] flex items-center justify-center">
                  {productImg ? (
                    <img src={productImg.publicUrl} alt="Foto Produk" className="h-full w-full object-cover" />
                  ) : (
                    <ImagePlus className="h-4 w-4 text-[#57544e]" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-[#141413] dark:text-[#f4f2ed]">
                    Foto Produk (Masuk ke Flow)
                  </div>
                  <label
                    htmlFor="custom-product-photo"
                    className="cursor-pointer text-[11px] font-semibold text-[#d94e28] hover:underline"
                  >
                    {uploadingAsset === 'product'
                      ? 'Mengunggah...'
                      : productImg
                      ? 'Ganti Foto Produk'
                      : 'Pilih Foto Produk'}
                    <input
                      id="custom-product-photo"
                      name="productImageFile"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => void handleUploadAsset('product', e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label
                  htmlFor="overview-skill-type"
                  className="block text-[11px] font-semibold text-[#141413] dark:text-[#f4f2ed] mb-1"
                >
                  Gaya Video Otomatis
                </label>
                <select
                  id="overview-skill-type"
                  name="skillType"
                  value={skillType}
                  onChange={(e) => setSkillType(e.target.value as ProductSkillType)}
                  className="w-full min-h-[36px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  <option value="auto">Otomatis Pilih (Furniture / Bebas)</option>
                  <option value="furniture">Khusus Furniture (Ukuran + Kekokohan)</option>
                  <option value="bebas">Produk Umum 10 Detik</option>
                </select>
              </div>
            </div>

            {!isSimpleMode && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label htmlFor="overview-prod-price" className="block text-[11px] text-[#57544e] mb-1">
                    Harga (Rp)
                  </label>
                  <input
                    id="overview-prod-price"
                    name="productPriceIdr"
                    type="number"
                    min={1000}
                    value={prodPrice}
                    onChange={(e) => setProdPrice(Number(e.target.value))}
                    className="w-full min-h-[34px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                  />
                </div>
                <div>
                  <label htmlFor="overview-prod-dims" className="block text-[11px] text-[#57544e] mb-1">
                    Ukuran Furniture (cm)
                  </label>
                  <input
                    id="overview-prod-dims"
                    name="dimensionsCm"
                    type="text"
                    placeholder="80 x 40 x 75 cm"
                    value={dimensionsCm}
                    onChange={(e) => setDimensionsCm(e.target.value)}
                    className="w-full min-h-[34px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                  />
                </div>
                <div>
                  <label htmlFor="overview-tiktok-query" className="block text-[11px] text-[#57544e] mb-1">
                    Kata Kunci Keranjang Kuning
                  </label>
                  <input
                    id="overview-tiktok-query"
                    name="tiktokProductQuery"
                    type="text"
                    placeholder="Kata kunci Etalase TikTok"
                    value={tiktokQuery}
                    onChange={(e) => setTiktokQuery(e.target.value)}
                    className="w-full min-h-[34px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {assetError && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300">
            {assetError}
          </div>
        )}

        {/* Simple Batch Count, Publish Mode & Upload Speed Settings */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <div className="text-[11px] font-semibold text-[#57544e] dark:text-[#a39e94] mb-1.5">
              Jumlah Video Otomatis:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[1, 3, 5, 10].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setBatchCount(cnt)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    batchCount === cnt
                      ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                      : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                  }`}
                >
                  {cnt} Video
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-[#57544e] dark:text-[#a39e94] mb-1.5">
              Setelah Video Selesai Dibuat:
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleSetPublishMode('draft')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  state.config.tiktokPublishMode !== 'publish'
                    ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                    : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                Simpan Draft (Aman)
              </button>
              <button
                type="button"
                onClick={() => void handleSetPublishMode('publish')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  state.config.tiktokPublishMode === 'publish'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                Langsung Posting
              </button>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-[#57544e] dark:text-[#a39e94] mb-1.5">
              Kecepatan Upload TikTok:
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleSetUploadSpeed(true)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  state.config.fastUploadMode !== false
                    ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                    : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                Cepat (Langsung)
              </button>
              <button
                type="button"
                onClick={() => void handleSetUploadSpeed(false)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  state.config.fastUploadMode === false
                    ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                    : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                Jeda Penuh (3–7 Mnt)
              </button>
            </div>
          </div>
        </div>

        {/* ONE BIG BEGINNER-FRIENDLY CTA + CHAT COMMAND SHORTCUT */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!state.isRunningBatch ? (
            <>
              <button
                type="button"
                disabled={runningSingle}
                onClick={() => void startAutoWorkflow()}
                className="inline-flex w-full sm:w-auto min-h-[42px] items-center justify-center gap-2 rounded-md bg-[#d94e28] px-5 py-2 text-xs font-bold text-white hover:bg-[#bf401e] disabled:opacity-50 transition shadow-sm"
              >
                {runningSingle ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                )}
                {sourceMode === 'custom_product' && (prodName.trim() || prodUrl.trim() || productImg)
                  ? `Buat & Upload Produk Ini (${batchCount} Video)`
                  : `Mulai Riset & Upload Otomatis (${batchCount} Video)`}
              </button>
              <button
                type="button"
                onClick={() => onChatWithWorker('tiktok-manajer')}
                className="inline-flex w-full sm:w-auto min-h-[42px] items-center justify-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-4 py-2 text-xs font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
              >
                <MessageSquare className="h-3.5 w-3.5 text-[#d94e28]" aria-hidden="true" />
                Atau Perintah via Chat Agent
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void apiRequest(state.isPaused ? '/api/batch/resume' : '/api/batch/pause', {
                    method: 'POST',
                  })
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-amber-600/40 bg-amber-500/10 px-4 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300"
              >
                {state.isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {state.isPaused ? 'Lanjutkan Otomatis' : 'Jeda Sebentar'}
              </button>
              <button
                type="button"
                onClick={() => void apiRequest('/api/batch/stop', { method: 'POST' })}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-rose-600/40 bg-rose-500/10 px-4 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Hentikan
              </button>
            </div>
          )}
        </div>
      </section>

      {/* LANGKAH 3: STATUS KERJA SAAT INI */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            {activeJob?.productImageUrl && (
              <img
                src={activeJob.productImageUrl}
                alt={activeJob.productName}
                className="h-12 w-12 shrink-0 rounded-md border border-[#e2ddd3] object-cover dark:border-[#2d2a26]"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#d94e28]">
                <span>
                  {activeJob
                    ? `Proses Video #${activeJob.cycleNumber} (${activeJob.durationSec || state.config.videoDurationSec || 10}s)`
                    : state.isRunningBatch
                    ? 'Mempersiapkan Batch...'
                    : 'Menunggu Perintah'}
                </span>
                {(activeJob || state.isRunningBatch) && (
                  <span className="inline-flex items-center rounded bg-[#d94e28] px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums text-white">
                    {activeJob ? activeJobPercent : batchPercent}%
                  </span>
                )}
                {activeJob?.skillUsed && (
                  <span className="inline-flex items-center gap-1 rounded bg-[#d94e28]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#d94e28]">
                    {activeJob.skillUsed === 'prompt-affliate-furniture'
                      ? `Gaya Furniture${activeJob.dimensionsCm ? ` · ${activeJob.dimensionsCm}` : ''}`
                      : 'Gaya Produk Bebas'}
                  </span>
                )}
                {activeJob?.yellowBasketStatus && (
                  <span
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      activeJob.yellowBasketStatus === 'attached'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <ShoppingBag className="h-2.5 w-2.5" aria-hidden="true" />
                    {activeJob.yellowBasketStatus === 'attached'
                      ? 'Keranjang Kuning Tertaut'
                      : 'Siap Cek Keranjang'}
                  </span>
                )}
              </div>
              <h3 className="mt-0.5 text-sm font-semibold text-[#141413] dark:text-[#f4f2ed] truncate">
                {activeJob ? activeJob.productName : 'Klik tombol Mulai Otomatis di atas'}
              </h3>
            </div>
          </div>

          {activeJob && (
            <div className="flex items-center gap-2">
              {activeJob.videoUrl ? (
                <button
                  type="button"
                  onClick={() => onPlayVideo(activeJob)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1 text-xs font-semibold text-white hover:bg-[#bf401e]"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  Tonton Video
                </button>
              ) : activeJob.storyboard.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onInspectJob(activeJob)}
                  className="min-h-[34px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#eae6dc] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                >
                  Lihat Konsep
                </button>
              ) : null}
              {!isSimpleMode && activeJob.videoUrl && (
                <button
                  type="button"
                  onClick={() => onInspectJob(activeJob)}
                  className="min-h-[34px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                >
                  Detail 12-Panel
                </button>
              )}
            </div>
          )}
        </div>

        {(activeJob || state.isRunningBatch) && (
          <div className="space-y-2 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110]">
            {(batchTotal > 1 || (state.isRunningBatch && !activeJob)) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                    Total Batch ({Math.min(batchProcessed + (state.isRunningBatch && batchProcessed < batchTotal ? 1 : 0), Math.max(1, batchTotal))}/{Math.max(1, batchTotal)} Produk)
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#d94e28]">
                    {batchPercent}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#e2ddd3] dark:bg-[#2d2a26]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isJobFailed ? 'bg-rose-600' : 'bg-[#d94e28]'
                    }`}
                    style={{ width: `${Math.max(state.isRunningBatch ? 3 : 0, Math.min(100, batchPercent))}%` }}
                  />
                </div>
              </div>
            )}

            {activeJob && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#57544e] dark:text-[#a39e94] truncate">
                    {activeStepHint || `Video #${activeJob.cycleNumber}`}
                  </span>
                  <span className="shrink-0 font-mono font-bold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
                    {activeJobPercent}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#e2ddd3] dark:bg-[#2d2a26]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isJobFailed
                        ? 'bg-rose-600'
                        : activeJob.status === 'completed'
                        ? 'bg-emerald-600'
                        : 'bg-[#d94e28]'
                    }`}
                    style={{ width: `${Math.max(activeJob.status === 'queued' ? 3 : 0, Math.min(100, activeJobPercent))}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {stages.map((label, idx) => {
            const failed = isJobFailed && stageIndex === idx;
            const done =
              (!isJobFailed && (stageIndex > idx || activeJob?.status === 'completed')) ||
              (isJobFailed && stageIndex > idx);
            const current = !isJobFailed && stageIndex === idx;
            return (
              <div
                key={label}
                className={`rounded-md border px-3 py-2 text-xs ${
                  failed
                    ? 'border-rose-600/50 bg-rose-500/10 text-rose-800 font-semibold dark:text-rose-300'
                    : current
                    ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#141413] font-semibold dark:text-[#f4f2ed]'
                    : done
                    ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                {failed ? `${label} · Gagal` : label}
              </div>
            );
          })}
        </div>

        {activeStepHint && (
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]">
            {activeStepHint}
          </div>
        )}

        {activeJob?.status === 'failed' && activeJob.errorMessage && (
          <div className="rounded-md border border-rose-600/40 bg-rose-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-300">
            <span className="min-w-0 flex-1 line-clamp-2">
              {formatUserFriendlyNote(activeJob.errorMessage, isSimpleMode)}
            </span>
            <button
              type="button"
              onClick={() => onGoToTab('koneksi')}
              className="shrink-0 rounded bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
            >
              Cek Akun
            </button>
          </div>
        )}
      </section>

      {/* DAFTAR PRODUK REAL DARI RISET TIKTOK */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Produk Laris Hasil Riset TikTok ({realResearchedProducts.length})
            </h3>
            <p className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Produk nyata yang diambil dari TikTok & siap dipromosikan otomatis.
            </p>
          </div>
          <button
            type="button"
            disabled={researching}
            onClick={() => void handleRunRealResearch()}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#d94e28] hover:underline disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${researching ? 'animate-spin' : ''}`} aria-hidden="true" />
            {researching ? 'Memindai TikTok...' : 'Perbarui Riset TikTok'}
          </button>
        </div>

        {realResearchedProducts.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5">
            {realResearchedProducts.slice(0, 6).map((prod) => (
              <div
                key={prod.id}
                className="flex items-start justify-between gap-3 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-2.5 dark:border-[#2d2a26] dark:bg-[#111110]"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded border border-[#e2ddd3] bg-white dark:border-[#2d2a26] flex items-center justify-center">
                    {prod.productImageUrl ? (
                      <img
                        src={prod.productImageUrl}
                        alt={prod.productName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ShoppingBag className="h-5 w-5 text-[#57544e]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed] line-clamp-1">
                        {prod.productName}
                      </span>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        {sourceLabel(prod.researchSource)}
                      </span>
                      {prod.tiktokProductId && (
                        <span className="rounded bg-[#d94e28]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#d94e28]">
                          Siap Keranjang
                        </span>
                      )}
                      {prod.skillType === 'furniture' && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          Skill Furniture{prod.dimensionsCm ? ` · ${prod.dimensionsCm}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#57544e] dark:text-[#a39e94]">
                      <span>{formatIdr(prod.priceIdr)}</span>
                      {prod.soldCountLabel && <span>· {prod.soldCountLabel}</span>}
                      <span>· Skor {prod.trendScore}/100</span>
                    </div>
                    {prod.potentialReason && (
                      <p className="text-[11px] text-[#57544e] dark:text-[#a39e94] line-clamp-1">
                        {prod.potentialReason}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={runningSingle}
                    onClick={() => void handleRunSpecificProduct(prod.id)}
                    className="rounded-md bg-[#d94e28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#bf401e] disabled:opacity-50 transition"
                  >
                    Buat Video Ini
                  </button>
                  {prod.productUrl && (
                    <a
                      href={prod.productUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-[#57544e] hover:text-[#141413] dark:text-[#a39e94]"
                    >
                      Cek Link <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-[#d5cfc4] bg-[#f6f4ef] p-3 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]">
            Belum ada data riset TikTok tersimpan. Klik <strong>Cari Produk Laris Sekarang</strong> atau langsung tekan tombol <strong>Mulai Riset & Upload Otomatis</strong>.
          </div>
        )}
      </section>

      {/* HASIL VIDEO SELESAI */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Video Selesai ({completedJobs.length})
            </h3>
            <p className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Di disk:{' '}
              <strong className="text-[#141413] dark:text-[#f4f2ed]">
                {storageStats
                  ? `${storageStats.mp4Count} MP4${
                      storageStats.pngCount > 0 ? ` + ${storageStats.pngCount} PNG` : ''
                    } (${(storageStats.totalBytes / (1024 * 1024)).toFixed(1)} MB)`
                  : 'memuat...'}
              </strong>{' '}
              · Otomatis simpan maks. {state.config.maxSavedUploadedVideos ?? 5} MP4 terbaru setelah upload.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#57544e] dark:text-[#a39e94]">Simpan MP4:</span>
            {[0, 3, 5, 10].map((lim) => {
              const activeLimit = state.config.maxSavedUploadedVideos ?? 5;
              return (
                <button
                  key={lim}
                  type="button"
                  disabled={pruningStorage}
                  onClick={() => void handleSetMaxSavedVideos(lim)}
                  className={`rounded px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                    activeLimit === lim
                      ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                      : 'border border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94]'
                  }`}
                >
                  {lim === 0 ? 'Hapus Langsung' : `Maks ${lim}`}
                </button>
              );
            })}
            <button
              type="button"
              disabled={pruningStorage}
              onClick={() => void handlePruneVideosNow()}
              title="Hapus file MP4 berlebih + screenshot debug lama sesuai batas"
              className="inline-flex items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-medium text-[#57544e] hover:border-[#d94e28] hover:text-[#d94e28] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
            >
              {pruningStorage ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              )}
              Bersihkan
            </button>
            <button
              type="button"
              disabled={pruningStorage || (storageStats !== null && storageStats.mp4Count === 0 && storageStats.pngCount === 0)}
              onClick={() => void handleClearAllStoredVideos()}
              title="Hapus semua file MP4 & debug dari disk sekarang tanpa mengubah aturan Maks simpan"
              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-40 dark:text-rose-300"
            >
              Hapus Semua MP4
            </button>
            {!isSimpleMode && (
              <button
                type="button"
                onClick={() => onGoToTab('lainnya')}
                className="ml-1 text-xs font-medium text-[#d94e28] hover:underline"
              >
                Lihat Riwayat & Biaya Lengkap
              </button>
            )}
          </div>
        </div>

        {storageFeedback && (
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]">
            {storageFeedback}
          </div>
        )}

        {completedJobs.length > 0 ? (
          <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
            {completedJobs.slice(0, 6).map((job) => (
              <div key={job.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[#57544e] dark:text-[#a39e94]">
                      #{job.cycleNumber}
                    </span>
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed] truncate">
                      {job.productName}
                    </span>
                    {job.yellowBasketStatus === 'attached' && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Keranjang Kuning Tertaut
                      </span>
                    )}
                    {job.uploadRemoteStatus && (
                      <span className="rounded bg-[#efece5] px-1.5 py-0.5 text-[10px] font-mono text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]">
                        {job.uploadRemoteStatus}
                      </span>
                    )}
                    {!job.videoUrl && (
                      <span className="rounded bg-[#f6f4ef] px-1.5 py-0.5 text-[10px] text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]">
                        MP4 dihapus (hemat storage)
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94] truncate">
                    {formatIdr(job.priceIdr)} · {job.uploadAccountUsed || 'TikTok'}
                    {job.videoTitle ? ` · "${job.videoTitle}"` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onPlayVideo(job)}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#d94e28] hover:border-[#d94e28] hover:text-white dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  {job.videoUrl ? 'Tonton' : 'Lihat Konsep'}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[#d5cfc4] bg-white p-4 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]">
            Belum ada video yang selesai. Klik tombol <strong>Mulai Riset & Upload Otomatis</strong> di atas.
          </div>
        )}
      </section>

      {/* PENGINGAT RAMAH DARI ASISTEN KANTOR */}
      {latestReminder && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d94e28] bg-white px-4 py-3 dark:bg-[#191816]">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[#d94e28]">
              {latestReminder.speakerName}: {latestReminder.title}
            </div>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94] line-clamp-2">
              {formatUserFriendlyNote(latestReminder.message, isSimpleMode)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChatWithWorker(latestReminder.speakerId)}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e]"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Tanya Asisten
          </button>
        </div>
      )}
    </div>
  );
};
