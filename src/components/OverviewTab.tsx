import React, { useEffect, useRef, useState } from 'react';
import type {
  OfficeRuntimeState,
  ProductSeed,
  ProductSkillType,
  VideoJob,
  WorkerNodeId,
} from '../../shared/types';
import {
  formatIdr,
  getResearchNichePreset,
  matchesProductNiche,
  RESEARCH_NICHES,
  scoreProductNicheMatch,
} from '../../shared/models';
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
  Plus,
  RefreshCw,
  Search,
  Send,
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
  deliveryMode?: 'telegram' | 'tiktok_auto';
  supportsProfileCheck?: boolean;
  telegramBotConfigured?: boolean;
  telegramGroupsCount?: number;
  desktopSession?: {
    desktopName: string;
    isIsolatedDesktop: boolean;
  };
  sharedStatus: {
    flowLoggedIn: boolean;
    tiktokLoggedIn: boolean;
    isOpen: boolean;
    isLocked: boolean;
  };
  flowProfiles: Array<{ id: string; label?: string; profileDir?: string; hasSession: boolean; flowLoggedIn?: boolean; isOpen?: boolean; isLocked?: boolean; hasApiKey: boolean }>;
  tiktokProfiles: Array<{ id: string; handle?: string; profileDir?: string; hasSession: boolean; tiktokLoggedIn?: boolean; isOpen?: boolean; isLocked?: boolean; hasToken: boolean }>;
  telegramProfiles?: Array<{ id: string; label?: string; authMode?: 'telegram_web' | 'bot_token'; profileDir?: string; hasSession: boolean; telegramLoggedIn?: boolean; isOpen?: boolean; isLocked?: boolean; hasBotToken: boolean }>;
}

function formatUserFriendlyNote(raw: string, isSimpleMode: boolean): string {
  const noAnsi = raw.replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim();
  if (!isSimpleMode) return noAnsi;
  if (/"videoFilePath":\s*null|"videoAssetId":/i.test(noAnsi)) {
    return 'Video AI belum selesai terunduh dari Google Flow. Silakan klik Mulai Otomatis lagi.';
  }
  if (/call log:|waiting for locator|subtree intercepts pointer events/i.test(noAnsi)) {
    if (/telegram|input-message-input|attach-file|popup-send-photo/i.test(noAnsi)) {
      return 'Gagal membuka atau mengirim ke grup/chat Telegram Web Chrome. Pastikan grup tersebut bisa dikirimi pesan (bukan channel baca-saja) atau coba klik Test Kirim / Deteksi Grup.';
    }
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
  const [selectedNiche, setSelectedNiche] = useState(state.config.preferredResearchNiche ?? '');
  const lastNicheInteractionAtRef = useRef(0);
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
  const [selectedResearchIds, setSelectedResearchIds] = useState<string[]>([]);
  const [showAllResearch, setShowAllResearch] = useState(false);
  const [runningSelected, setRunningSelected] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [researching, setResearching] = useState(false);
  const [researchFeedback, setResearchFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [readiness, setReadiness] = useState<ReadinessLite | null>(null);
  const [loginFeedback, setLoginFeedback] = useState<string | null>(null);
  const [openingBrowser, setOpeningBrowser] = useState(false);
  const [loggingOutKind, setLoggingOutKind] = useState<'flow' | 'tiktok' | 'telegram' | null>(null);
  const [checkingCredits, setCheckingCredits] = useState(false);
  const [checkingTiktokHandle, setCheckingTiktokHandle] = useState(false);
  const [finishingLogin, setFinishingLogin] = useState(false);
  const [showAddFlow, setShowAddFlow] = useState(false);
  const [newFlowLabel, setNewFlowLabel] = useState('');
  const [newFlowEmail, setNewFlowEmail] = useState('');
  const [showAddTiktok, setShowAddTiktok] = useState(false);
  const [newTiktokHandle, setNewTiktokHandle] = useState('');
  const [newTiktokGroupId, setNewTiktokGroupId] = useState('');
  const [showAddTgAcc, setShowAddTgAcc] = useState(false);
  const [newTgAccLabel, setNewTgAccLabel] = useState('');
  const [newTgAccMode, setNewTgAccMode] = useState<'telegram_web' | 'bot_token'>('telegram_web');
  const [newTgAccToken, setNewTgAccToken] = useState('');
  const [newTgAccTarget, setNewTgAccTarget] = useState('Saved Messages');
  const [tgTokenInput, setTgTokenInput] = useState(state.config.telegramBotToken || '');
  const [showAddTgGroup, setShowAddTgGroup] = useState(false);
  const [newTgLabel, setNewTgLabel] = useState('');
  const [newTgChatId, setNewTgChatId] = useState('');
  const [newTgTopicId, setNewTgTopicId] = useState('');
  const [tgBusy, setTgBusy] = useState<string | null>(null);
  const [tgFeedback, setTgFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [resendingJobId, setResendingJobId] = useState<string | null>(null);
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

  useEffect(() => {
    if (Date.now() - lastNicheInteractionAtRef.current < 3000) return;
    if (typeof state.config.preferredResearchNiche === 'string') {
      setSelectedNiche(state.config.preferredResearchNiche);
    }
  }, [state.config.preferredResearchNiche]);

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

  const tiktokAccounts = state.uploadAccounts.filter((a) => a.platform === 'tiktok');
  const telegramGroups = state.telegramGroups ?? [];
  const selectedFlowId = state.config.selectedFlowAccountId || state.flowAccounts[0]?.id || 'flow-01';
  const activeFlowAcc =
    (selectedFlowId !== 'auto'
      ? state.flowAccounts.find((a) => a.id === selectedFlowId)
      : undefined) ??
    state.flowAccounts.find((a) => a.status === 'active') ??
    state.flowAccounts.find((a) => a.status !== 'disabled') ??
    state.flowAccounts[0];
  const selectedTiktokId = state.config.selectedUploadAccountId || tiktokAccounts[0]?.id || 'tt-acc-1';
  const activeTiktokAcc = tiktokAccounts.find((a) => a.id === selectedTiktokId) ?? tiktokAccounts[0];
  const telegramAccounts = state.telegramAccounts ?? [];
  const selectedTgAccId =
    state.config.selectedTelegramAccountId ||
    activeTiktokAcc?.telegramAccountId ||
    telegramAccounts[0]?.id ||
    'tg-acc-1';
  const activeTgAcc = telegramAccounts.find((a) => a.id === selectedTgAccId) ?? telegramAccounts[0];
  const tgAuthMode: 'telegram_web' | 'bot_token' =
    activeTgAcc?.authMode === 'bot_token' ? 'bot_token' : 'telegram_web';
  const backendSupportsMultiTg =
    !readiness || (Array.isArray(readiness.telegramProfiles) && readiness.supportsProfileCheck === true);
  const selectedTgGroupId =
    state.config.selectedTelegramGroupId || activeTiktokAcc?.telegramGroupId || '';
  const activeTgGroup = telegramGroups.find((g) => g.id === selectedTgGroupId);
  const resolvedTgChatId =
    activeTgGroup?.chatId ||
    activeTgGroup?.targetQuery ||
    activeTiktokAcc?.telegramChatId ||
    activeTgAcc?.defaultTarget ||
    (tgAuthMode === 'telegram_web' ? 'Saved Messages' : '');
  const resolvedTgTopicId = activeTgGroup?.topicId || activeTiktokAcc?.telegramTopicId || activeTgAcc?.defaultTopicId || '';
  const resolvedTgLabel =
    activeTgGroup?.label ||
    activeTiktokAcc?.telegramGroupLabel ||
    (resolvedTgChatId
      ? `${resolvedTgChatId}${resolvedTgTopicId ? ` · Topik #${resolvedTgTopicId}` : ''}`
      : '');
  const isTelegramDelivery = state.config.deliveryMode !== 'tiktok_auto';
  const activeFlowProf = readiness?.flowProfiles.find((p) => p.id === activeFlowAcc?.id);
  const activeTiktokProf = readiness?.tiktokProfiles.find((p) => p.id === activeTiktokAcc?.id);
  const activeTgProf = readiness?.telegramProfiles?.find((p) => p.id === activeTgAcc?.id);
  const browserWindowOpen = Boolean(
    activeFlowProf?.isOpen ||
      activeFlowProf?.isLocked ||
      activeTiktokProf?.isOpen ||
      activeTiktokProf?.isLocked ||
      activeTgProf?.isOpen ||
      activeTgProf?.isLocked ||
      readiness?.sharedStatus?.isOpen ||
      readiness?.sharedStatus?.isLocked
  );

  useEffect(() => {
    setTgTokenInput(activeTgAcc?.botToken ?? state.config.telegramBotToken ?? '');
  }, [activeTgAcc?.id, activeTgAcc?.botToken, state.config.telegramBotToken]);

  useEffect(() => {
    if (!browserWindowOpen) return;
    const timer = window.setInterval(() => {
      loadReadiness();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [browserWindowOpen]);

  const handleSelectFlowAccount = async (flowId: string) => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ selectedFlowAccountId: flowId }),
    });
  };

  const handleSelectTiktokAccount = async (accId: string) => {
    const acc = tiktokAccounts.find((a) => a.id === accId);
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({
        selectedUploadAccountId: accId,
        selectedTelegramAccountId: acc?.telegramAccountId || selectedTgAccId,
        selectedTelegramGroupId: acc?.telegramGroupId || '',
      }),
    });
  };

  const handleSelectTelegramAccount = async (tgAccId: string) => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ selectedTelegramAccountId: tgAccId }),
    });
    if (activeTiktokAcc) {
      await apiRequest(`/api/upload-accounts/${activeTiktokAcc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ telegramAccountId: tgAccId }),
      });
    }
    loadReadiness();
  };

  const handleSelectTelegramGroupForActiveAccount = async (groupId: string) => {
    const grp = telegramGroups.find((g) => g.id === groupId);
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ selectedTelegramGroupId: groupId }),
    });
    if (activeTiktokAcc && grp) {
      await apiRequest(`/api/upload-accounts/${activeTiktokAcc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          telegramAccountId: grp.telegramAccountId || activeTgAcc?.id,
          telegramGroupId: grp.id,
          telegramChatId: grp.chatId,
          telegramTopicId: grp.topicId || undefined,
          telegramGroupLabel: grp.label,
        }),
      });
    }
  };

  const handleAddTelegramAccountQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTgAccLabel.trim()) return;
    setTgBusy('add-tg-acc');
    setTgFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; account: { id: string; label: string } }>('/api/telegram-accounts', {
        method: 'POST',
        body: JSON.stringify({
          label: newTgAccLabel.trim(),
          authMode: newTgAccMode,
          botToken: newTgAccMode === 'bot_token' ? newTgAccToken.trim() || undefined : undefined,
          defaultTarget: newTgAccTarget.trim() || (newTgAccMode === 'telegram_web' ? 'Saved Messages' : ''),
        }),
      });
      setNewTgAccLabel('');
      setNewTgAccToken('');
      setNewTgAccTarget('Saved Messages');
      setShowAddTgAcc(false);
      if (res.account?.id) {
        await handleSelectTelegramAccount(res.account.id);
      }
      setTgFeedback({
        type: 'success',
        text:
          newTgAccMode === 'telegram_web'
            ? `Akun "${res.account?.label}" ditambahkan (Mode Chrome QR). Klik "Login Chrome Tele" untuk scan QR akun tersebut.`
            : `Akun Bot "${res.account?.label}" ditambahkan.`,
      });
      loadReadiness();
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menambah akun Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleDeleteTelegramAccountQuick = async (id: string, label: string) => {
    setTgBusy('del-tg-acc');
    setTgFeedback(null);
    try {
      await apiRequest(`/api/telegram-accounts/${id}`, { method: 'DELETE' });
      setTgFeedback({ type: 'success', text: `Akun Telegram "${label}" dihapus.` });
      loadReadiness();
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleSwitchTelegramAccMode = async (mode: 'telegram_web' | 'bot_token') => {
    if (!activeTgAcc) return;
    setTgBusy('switch-mode');
    setTgFeedback(null);
    try {
      await apiRequest(`/api/telegram-accounts/${activeTgAcc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ authMode: mode }),
      });
      loadReadiness();
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah mode Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleAddFlowQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFlowLabel.trim()) return;
    const res = await apiRequest<{ ok: boolean; account: { id: string } }>('/api/flow-accounts', {
      method: 'POST',
      body: JSON.stringify({
        label: newFlowLabel.trim(),
        email: newFlowEmail.trim() || undefined,
      }),
    });
    setNewFlowLabel('');
    setNewFlowEmail('');
    setShowAddFlow(false);
    if (res.account?.id) {
      await handleSelectFlowAccount(res.account.id);
    }
    loadReadiness();
  };

  const handleAddTiktokQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTiktokHandle.trim()) return;
    const chosenGrp = telegramGroups.find((g) => g.id === newTiktokGroupId);
    const res = await apiRequest<{ ok: boolean; account: { id: string } }>('/api/upload-accounts', {
      method: 'POST',
      body: JSON.stringify({
        handle: newTiktokHandle.trim(),
        platform: 'tiktok',
        telegramAccountId: activeTgAcc?.id,
        telegramGroupId: chosenGrp?.id,
        telegramChatId: chosenGrp?.chatId,
        telegramTopicId: chosenGrp?.topicId,
        telegramGroupLabel: chosenGrp?.label,
      }),
    });
    setNewTiktokHandle('');
    setNewTiktokGroupId('');
    setShowAddTiktok(false);
    if (res.account?.id) {
      await handleSelectTiktokAccount(res.account.id);
    }
    loadReadiness();
  };

  const handleSaveTelegramBotToken = async () => {
    setTgBusy('save-token');
    setTgFeedback(null);
    try {
      if (activeTgAcc) {
        await apiRequest(`/api/telegram-accounts/${activeTgAcc.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            authMode: 'bot_token',
            botToken: tgTokenInput.trim(),
          }),
        });
      }
      await apiRequest('/api/config', {
        method: 'PATCH',
        body: JSON.stringify({
          telegramBotToken: tgTokenInput.trim(),
          deliveryMode: 'telegram',
        }),
      });
      loadReadiness();
      setTgFeedback({
        type: 'success',
        text: `Bot Token Telegram untuk "${activeTgAcc?.label || 'Telegram'}" disimpan!`,
      });
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan Bot Token Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleDiscoverTelegramGroups = async () => {
    setTgBusy('discover');
    setTgFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        authMode?: 'telegram_web' | 'bot_token';
        botUsername: string;
        groups: Array<{ id: string; label: string; chatId: string; topicId?: string }>;
      }>('/api/telegram/discover-chats', {
        method: 'POST',
        body: JSON.stringify({
          telegramAccountId: activeTgAcc?.id,
          botToken: activeTgAcc?.authMode === 'bot_token' ? tgTokenInput.trim() : undefined,
        }),
      });
      loadReadiness();
      if (res.groups.length === 0) {
        setTgFeedback({
          type: 'error',
          text:
            res.authMode === 'telegram_web'
              ? 'Belum terlihat daftar chat di Telegram Web. Pastikan sudah scan QR dan ada minimal 1 chat/grup.'
              : `Bot ${res.botUsername} terhubung, tetapi belum melihat pesan grup baru. Kirim 1 pesan di grup Anda lalu klik Deteksi lagi.`,
        });
      } else {
        setTgFeedback({
          type: 'success',
          text: `${res.botUsername} mendeteksi ${res.groups.length} grup/chat Telegram. Pilih tujuan di dropdown Grup Tujuan.`,
        });
        if (!selectedTgGroupId && res.groups[0]) {
          await handleSelectTelegramGroupForActiveAccount(res.groups[0].id);
        }
      }
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mendeteksi grup Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleAddTelegramGroupQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTgChatId.trim()) return;
    setTgBusy('add-group');
    setTgFeedback(null);
    try {
      await apiRequest('/api/telegram-groups', {
        method: 'POST',
        body: JSON.stringify({
          label: newTgLabel.trim() || undefined,
          chatId: newTgChatId.trim(),
          targetQuery: newTgChatId.trim(),
          topicId: newTgTopicId.trim() || undefined,
          telegramAccountId: activeTgAcc?.id,
          bindUploadAccountId: activeTiktokAcc?.id,
        }),
      });
      setNewTgLabel('');
      setNewTgChatId('');
      setNewTgTopicId('');
      setShowAddTgGroup(false);
      loadReadiness();
      setTgFeedback({
        type: 'success',
        text: `Tujuan Telegram tersimpan & langsung dipasangkan ke akun ${activeTiktokAcc?.handle || 'TikTok'}.`,
      });
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan tujuan Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleTestTelegram = async () => {
    setTgBusy('test');
    setTgFeedback(null);
    try {
      const res = await apiRequest<{ botUsername: string; chatTitle: string }>('/api/telegram/test', {
        method: 'POST',
        body: JSON.stringify({
          telegramAccountId: activeTgAcc?.id,
          botToken: activeTgAcc?.authMode === 'bot_token' ? tgTokenInput.trim() : undefined,
          chatId: resolvedTgChatId || 'Saved Messages',
          topicId: resolvedTgTopicId || undefined,
        }),
      });
      setTgFeedback({
        type: 'success',
        text: `Tes kirim berhasil! ${res.botUsername} mengirim pesan uji ke "${res.chatTitle}".`,
      });
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal tes kirim pesan ke Telegram.',
      });
    } finally {
      setTgBusy(null);
    }
  };

  const handleResendJobToTelegram = async (jobId: string) => {
    if (resendingJobId) return;
    setResendingJobId(jobId);
    setTgFeedback(null);
    try {
      const res = await apiRequest<{ result: { detail: string } }>(`/api/jobs/${jobId}/resend-telegram`, {
        method: 'POST',
        body: '{}',
      });
      setTgFeedback({
        type: 'success',
        text: res.result.detail || 'Video berhasil dikirim ulang ke Telegram!',
      });
    } catch (err) {
      setTgFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim ulang video ke Telegram.',
      });
    } finally {
      setResendingJobId(null);
    }
  };

  const handleQuickLogin = async (kind: 'both' | 'flow' | 'tiktok' | 'telegram' = 'both') => {
    if (kind === 'telegram' && !backendSupportsMultiTg) {
      setTgFeedback({
        type: 'error',
        text: 'Server backend port 3001 masih versi lama! Tutup terminal START-KANTOR-AI.bat yang lama, lalu klik 2x START-KANTOR-AI.bat untuk menjalankan ulang server terbaru.',
      });
      return;
    }
    if (openingBrowser) return;
    setOpeningBrowser(true);
    setLoginFeedback(null);
    try {
      const targetAccountId =
        kind === 'tiktok'
          ? activeTiktokAcc?.id || 'tt-acc-1'
          : kind === 'telegram'
          ? activeTgAcc?.id || 'tg-acc-1'
          : activeFlowAcc?.id || 'flow-01';
      const res = await apiRequest<{ browserName: string }>('/api/browser/login', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId: targetAccountId }),
      });
      setLoginFeedback(
        kind === 'flow'
          ? `${res.browserName} terbuka untuk ${activeFlowAcc?.label || 'Google Flow'}. Login dulu di sana, lalu TUTUP Chrome itu atau klik Simpan Login.`
          : kind === 'tiktok'
          ? `${res.browserName} terbuka untuk ${activeTiktokAcc?.handle || 'TikTok'}. Login dulu di sana, lalu TUTUP Chrome itu.`
          : kind === 'telegram'
          ? `${res.browserName} terbuka ke Telegram Web untuk "${activeTgAcc?.label || 'Telegram'}". Scan QR / login OTP di sana, lalu TUTUP Chrome atau klik Simpan Login.`
          : `${res.browserName} terbuka dengan 2 tab (Google Flow & TikTok). Login dulu di sana, lalu TUTUP Chrome itu supaya sistem siap.`
      );
      loadReadiness();
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal membuka Chrome login.');
    } finally {
      setOpeningBrowser(false);
    }
  };

  const handleQuickLogoutAndReopen = async (kind: 'flow' | 'tiktok' | 'telegram') => {
    setLoggingOutKind(kind);
    setLoginFeedback(null);
    try {
      const targetAccountId =
        kind === 'tiktok'
          ? activeTiktokAcc?.id || 'tt-acc-1'
          : kind === 'telegram'
          ? activeTgAcc?.id || 'tg-acc-1'
          : activeFlowAcc?.id || 'flow-01';
      const res = await apiRequest<{ launched?: { browserName?: string } }>('/api/browser/logout', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId: targetAccountId, reopenLogin: true }),
      });
      const bName = res.launched?.browserName || 'Chrome Studio';
      setLoginFeedback(
        kind === 'flow'
          ? `Akun ${activeFlowAcc?.label || 'Google Flow'} lama keluar dan ${bName} terbuka untuk ganti akun Gmail!`
          : kind === 'telegram'
          ? `Sesi Telegram "${activeTgAcc?.label || 'Telegram'}" keluar dan ${bName} terbuka untuk scan QR akun Telegram baru!`
          : `Akun ${activeTiktokAcc?.handle || 'TikTok'} lama keluar dan ${bName} terbuka untuk login ulang!`
      );
      loadReadiness();
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal logout akun.');
    } finally {
      setLoggingOutKind(null);
    }
  };

  const handleCheckFlowCredits = async () => {
    const primaryFlow = activeFlowAcc;
    if (!primaryFlow || checkingCredits) return;
    setCheckingCredits(true);
    setLoginFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        account: { label: string; email?: string; realCreditsRemaining?: number | null; creditResetLabel?: string | null };
        snapshot: { credits: number | null; email?: string | null; resetLabel?: string | null };
      }>(`/api/flow-accounts/${primaryFlow.id}/check-credits`, { method: 'POST', body: '{}' });
      const cr = res.snapshot?.credits;
      const email = res.snapshot?.email || res.account?.email || primaryFlow.label;
      const rst = res.snapshot?.resetLabel ? ` · ${res.snapshot.resetLabel}` : '';
      setLoginFeedback(
        typeof cr === 'number'
          ? cr < 30
            ? `Saldo ${primaryFlow.label} (${email}): tersisa ${cr} kredit (kurang untuk 1 video 10 dtk — disarankan ganti akun Flow)${rst}.`
            : `Saldo ${primaryFlow.label} (${email}): tersisa ${cr} kredit${rst}.`
          : `Akun Flow ${primaryFlow.label} (${email}) terhubung.`
      );
      loadReadiness();
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal mengecek saldo kredit Google Flow.');
    } finally {
      setCheckingCredits(false);
    }
  };

  const handleCheckTiktokUsername = async () => {
    if (!backendSupportsMultiTg) {
      setLoginFeedback(
        'Server backend port 3001 masih versi sebelum update Cek Username. Tutup jendela terminal lama lalu jalankan ulang START-KANTOR-AI.bat sekali saja.'
      );
      return;
    }
    const primaryTiktok = activeTiktokAcc;
    if (!primaryTiktok || checkingTiktokHandle) return;
    setCheckingTiktokHandle(true);
    setLoginFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        account: { handle: string };
        status: { tiktokLoggedIn: boolean; tiktokHandle?: string | null };
      }>(`/api/upload-accounts/${primaryTiktok.id}/check-profile`, {
        method: 'POST',
        body: JSON.stringify({ closeIfOpen: true }),
      });
      loadReadiness();
      if (res.status?.tiktokHandle) {
        setLoginFeedback(`Username TikTok terdeteksi & diperbarui: ${res.status.tiktokHandle}.`);
      } else if (!res.status?.tiktokLoggedIn) {
        setLoginFeedback('Akun TikTok belum login di Chrome. Klik "Login Chrome TikTok" dulu.');
      } else {
        setLoginFeedback(
          `Sesi TikTok terhubung (${res.account.handle}). Jika username belum berubah, buka halaman Profil TikTok di Chrome lalu klik Cek Username lagi.`
        );
      }
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal membaca username TikTok dari Chrome.');
    } finally {
      setCheckingTiktokHandle(false);
    }
  };

  const handleFinishLoginAndVerify = async () => {
    if (finishingLogin) return;
    setFinishingLogin(true);
    setLoginFeedback(null);
    try {
      const flowProfId = activeFlowProf?.profileDir || activeFlowAcc?.profileDir || activeFlowAcc?.id || 'flow-01';
      const ttProfId = activeTiktokProf?.profileDir || activeTiktokAcc?.profileDir || activeTiktokAcc?.id || 'flow-01';
      const tgProfId = activeTgProf?.profileDir || activeTgAcc?.profileDir || activeTgAcc?.id || 'tg-acc-1';
      const res = await apiRequest<{
        ok: boolean;
        status: { flowLoggedIn: boolean; tiktokLoggedIn: boolean; telegramLoggedIn?: boolean };
        creditSnapshot?: { credits: number | null; email?: string | null; resetLabel?: string | null } | null;
      }>('/api/browser/verify', {
        method: 'POST',
        body: JSON.stringify({ profileId: flowProfId, closeIfOpen: true, checkCredits: true }),
      });
      let ttReady = res.status.tiktokLoggedIn;
      if (ttProfId !== flowProfId) {
        const resTt = await apiRequest<{ status: { tiktokLoggedIn: boolean; tiktokHandle?: string | null } }>(
          '/api/browser/verify',
          {
            method: 'POST',
            body: JSON.stringify({ profileId: ttProfId, closeIfOpen: true, checkCredits: false, refreshIdentity: true }),
          }
        ).catch(() => null);
        if (resTt) ttReady = resTt.status.tiktokLoggedIn;
      }
      let tgReady = Boolean(res.status.telegramLoggedIn);
      if (tgAuthMode === 'telegram_web' && tgProfId !== flowProfId) {
        const resTg = await apiRequest<{ status: { telegramLoggedIn?: boolean } }>('/api/browser/verify', {
          method: 'POST',
          body: JSON.stringify({ profileId: tgProfId, closeIfOpen: true, checkCredits: false, refreshIdentity: true }),
        }).catch(() => null);
        if (resTg) tgReady = Boolean(resTg.status.telegramLoggedIn);
      }
      loadReadiness();
      const flowTxt = res.status.flowLoggedIn
        ? typeof res.creditSnapshot?.credits === 'number'
          ? `Siap (${res.creditSnapshot.credits} kredit · ${res.creditSnapshot.email || 'akun aktif'})`
          : 'Siap'
        : 'Belum Login';
      const ttTxt = ttReady ? 'Siap' : 'Belum Login';
      const tgTxt =
        activeTgAcc?.authMode === 'bot_token'
          ? activeTgProf?.hasBotToken || tgTokenInput.trim()
            ? 'Bot Token Siap'
            : 'Belum Isi Token'
          : tgReady
          ? 'Chrome QR Siap'
          : 'Belum Scan QR';
      setLoginFeedback(`Status Login Disimpan: Google Flow = ${flowTxt} | TikTok = ${ttTxt} | Telegram = ${tgTxt}.`);
    } catch (err) {
      setLoginFeedback(err instanceof Error ? err.message : 'Gagal menyimpan & memeriksa sesi Chrome.');
    } finally {
      setFinishingLogin(false);
    }
  };

  const handleSelectNiche = (nicheId: string) => {
    lastNicheInteractionAtRef.current = Date.now();
    setSelectedNiche(nicheId);
    setSelectedResearchIds([]);
    setSelectionNotice(null);
    void apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ preferredResearchNiche: nicheId }),
    }).catch(() => {});
  };

  const handleRunRealResearch = async (overrideNiche?: string) => {
    if (researching) return;
    const nicheToRun = typeof overrideNiche === 'string' ? overrideNiche : selectedNiche;
    lastNicheInteractionAtRef.current = Date.now();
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
        body: JSON.stringify({ niche: nicheToRun }),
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
            body: JSON.stringify({
              productId: res.product.id,
              flowAccountId: selectedFlowId,
              uploadAccountId: selectedTiktokId,
              telegramAccountId: selectedTgAccId,
              telegramGroupId: selectedTgGroupId,
            }),
          });
          return;
        }
      }

      if (batchCount <= 1) {
        await apiRequest('/api/batch/single', {
          method: 'POST',
          body: JSON.stringify({
            flowAccountId: selectedFlowId,
            uploadAccountId: selectedTiktokId,
            telegramAccountId: selectedTgAccId,
            telegramGroupId: selectedTgGroupId,
          }),
        });
      } else {
        await apiRequest('/api/batch/start', {
          method: 'POST',
          body: JSON.stringify({
            count: batchCount,
            flowAccountId: selectedFlowId,
            uploadAccountId: selectedTiktokId,
            telegramAccountId: selectedTgAccId,
            telegramGroupId: selectedTgGroupId,
          }),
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
        body: JSON.stringify({
          productId,
          flowAccountId: selectedFlowId,
          uploadAccountId: selectedTiktokId,
          telegramAccountId: selectedTgAccId,
          telegramGroupId: selectedTgGroupId,
        }),
      });
    } finally {
      setRunningSingle(false);
    }
  };

  const flowLoginCount = readiness?.flowProfiles.filter((p) => p.hasSession).length ?? 0;
  const isRealMode =
    state.config.videoEngine !== 'simulation' ||
    (!isTelegramDelivery && state.config.tiktokUploadEngine !== 'simulation');

  const flowAuthReady =
    state.config.videoEngine === 'google_veo_api'
      ? Boolean(readiness?.hasGeminiKey || readiness?.flowProfiles.some((p) => p.hasApiKey))
      : state.config.videoEngine === 'google_flow_browser'
      ? Boolean(activeFlowProf?.hasSession || flowLoginCount > 0)
      : true;

  const telegramReady =
    tgAuthMode === 'bot_token'
      ? Boolean(
          (activeTgAcc?.botToken?.trim() || state.config.telegramBotToken?.trim() || activeTgProf?.hasBotToken) &&
            resolvedTgChatId
        )
      : Boolean(activeTgProf?.telegramLoggedIn || activeTgProf?.hasSession);

  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0] ?? null;
  const completedJobs = state.jobs.filter((j) => j.status === 'completed');
  const activeNichePreset = getResearchNichePreset(selectedNiche);
  const allRealResearchedProducts = state.productCatalog.filter(
    (p) => p.researchSource && p.researchSource !== 'sample'
  );
  const realResearchedProducts = allRealResearchedProducts
    .filter((p) => !selectedNiche || matchesProductNiche(p, selectedNiche))
    .sort((a, b) => {
      const scoreCard = (p: ProductSeed) =>
        (selectedNiche ? scoreProductNicheMatch(p, selectedNiche) * 400 : 0) +
        (p.tiktokProductId ? (selectedNiche ? 250 : 1000) : 0) +
        ((p.promotionCount ?? 0) === 0 ? 300 : -200) +
        (p.weeklyTrendStatus === 'green_rising' ? 90 : p.isSaturated ? -75 : 0) +
        (p.weeklyGrowthScore ?? p.trendScore);
      const diff = scoreCard(b) - scoreCard(a);
      if (diff !== 0) return diff;
      return (Date.parse(b.fetchedAt || '') || 0) - (Date.parse(a.fetchedAt || '') || 0);
    });
  const visibleResearchedProducts = realResearchedProducts.slice(0, showAllResearch ? 18 : 6);
  const selectedVisibleItems = visibleResearchedProducts
    .map((prod, idx) => ({ prod, num: idx + 1 }))
    .filter(({ prod }) => selectedResearchIds.includes(prod.id));

  const toggleResearchSelection = (productId: string) => {
    setSelectionNotice(null);
    setSelectedResearchIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const handleToggleSelectAllVisible = () => {
    setSelectionNotice(null);
    const visibleIds = visibleResearchedProducts.map((p) => p.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedResearchIds.includes(id));
    if (allSelected) {
      setSelectedResearchIds([]);
    } else {
      setSelectedResearchIds(visibleIds);
    }
  };

  const handleRunSelectedProducts = async () => {
    if (runningSelected || runningSingle || selectedVisibleItems.length === 0) return;
    setRunningSelected(true);
    setSelectionNotice(null);
    try {
      const ids = selectedVisibleItems.map((item) => item.prod.id);
      const numsLabel = selectedVisibleItems.map((item) => `#${item.num}`).join(', ');
      const res = await apiRequest<{
        ok: boolean;
        queuedCount: number;
        queuedProducts: Array<{ id: string; productName: string }>;
      }>('/api/batch/selected', {
        method: 'POST',
        body: JSON.stringify({
          productIds: ids,
          flowAccountId: selectedFlowId,
          uploadAccountId: selectedTiktokId,
          telegramAccountId: selectedTgAccId,
          telegramGroupId: selectedTgGroupId,
        }),
      });
      setSelectedResearchIds([]);
      setSelectionNotice({
        type: 'success',
        text: `Mulai memproses ${res.queuedCount} produk terpilih (${numsLabel}): ${res.queuedProducts
          .map((p) => p.productName.split(/\s+/).slice(0, 3).join(' '))
          .join(' → ')}.`,
      });
    } catch (err) {
      setSelectionNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan batch produk terpilih.',
      });
    } finally {
      setRunningSelected(false);
    }
  };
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
    isTelegramDelivery ? '3. Kirim ke Telegram' : '3. Upload + Keranjang',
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
      {/* LANGKAH 1: PILIH AKUN GOOGLE FLOW, TIKTOK, GRUP TELEGRAM & FOTO MODEL */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              1. Pilih Akun Google Flow, TikTok, Grup Telegram &amp; Foto Model
            </h2>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
              Simpan banyak akun Flow, TikTok &amp; grup Telegram. Video resolusi terbaik dikirim otomatis ke grup Telegram tujuan beserta caption &amp; ID Keranjang.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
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

        {readiness?.desktopSession?.isIsolatedDesktop && (
          <div className="rounded-md border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-xs text-[#141413] dark:text-[#f4f2ed] space-y-1">
            <div className="font-semibold text-amber-800 dark:text-amber-300">
              Mode Desktop Terisolasi Terdeteksi ({readiness.desktopSession.desktopName})
            </div>
            <p className="text-[11px] leading-relaxed text-[#57544e] dark:text-[#d6d2c9]">
              Server KANTOR AI saat ini dijalankan dari terminal sandbox AI sehingga jendela Chrome Login tidak dapat tampil ke layar Windows Anda (terbuka di desktop tersembunyi). Klik dua kali file{' '}
              <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[10px] dark:bg-white/10">
                START-KANTOR-AI.bat
              </code>{' '}
              di folder <code className="font-mono text-[10px]">E:\KANTOR AI</code> (atau jalankan{' '}
              <code className="font-mono text-[10px]">npm run dev</code> di CMD/PowerShell Anda sendiri) agar Chrome tampil langsung di layar.
            </p>
          </div>
        )}

        {!backendSupportsMultiTg && (
          <div className="rounded-md border border-rose-500/60 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 space-y-1">
            <div className="font-semibold">
              Server API Port 3001 Masih Versi Lama (Harap Restart Aplikasi)
            </div>
            <p className="text-[11px]">
              Tampilan baru sudah aktif, tetapi server API port 3001 belum direstart sejak sebelum pembaruan Telegram. Tutup jendela terminal lama lalu klik dua kali{' '}
              <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[10px] dark:bg-white/10">
                START-KANTOR-AI.bat
              </code>{' '}
              di <code className="font-mono text-[10px]">E:\KANTOR AI</code>.
            </p>
          </div>
        )}

        {loginFeedback && (
          <div className="rounded-md border border-[#d94e28] bg-[#f6f4ef] px-3 py-2 text-xs text-[#141413] dark:bg-[#111110] dark:text-[#f4f2ed]">
            {loginFeedback}
          </div>
        )}

        {tgFeedback && (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              tgFeedback.type === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            {tgFeedback.text}
          </div>
        )}

        <div className="space-y-2.5 text-xs">
          {/* KARTU 1: GOOGLE FLOW */}
          {(() => {
            const primaryFlow = activeFlowAcc;
            const realCredits = primaryFlow?.realCreditsRemaining;
            const hasNumericCredits = typeof realCredits === 'number';
            const isFlowOut =
              primaryFlow?.status === 'insufficient_credits' ||
              (hasNumericCredits && realCredits < 20);
            const isFlowLow = hasNumericCredits && realCredits >= 20 && realCredits < 30;
            const showEmail =
              primaryFlow?.email && !primaryFlow.email.endsWith('@kantor-ai.id')
                ? primaryFlow.email
                : null;
            const activeLoggedFlow = Boolean(activeFlowProf?.hasSession);

            return (
              <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {flowAuthReady && !isFlowOut ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : (
                      <AlertCircle
                        className={`h-4 w-4 shrink-0 ${isFlowOut ? 'text-rose-600' : 'text-amber-500'}`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      A. Akun Google Flow ({state.flowAccounts.length})
                    </span>
                    {isRealMode && activeLoggedFlow && hasNumericCredits && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold whitespace-nowrap ${
                          isFlowOut
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : isFlowLow
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {realCredits} kredit
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isRealMode && (
                      <>
                        <button
                          type="button"
                          disabled={openingBrowser}
                          onClick={() => void handleQuickLogin('flow')}
                          className="whitespace-nowrap rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                        >
                          {openingBrowser ? 'Membuka...' : activeLoggedFlow ? 'Buka Flow' : 'Login Flow'}
                        </button>
                        {activeLoggedFlow && (
                          <button
                            type="button"
                            disabled={checkingCredits}
                            onClick={() => void handleCheckFlowCredits()}
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-medium text-[#57544e] hover:border-[#d94e28] hover:text-[#d94e28] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
                          >
                            <RefreshCw className={`h-2.5 w-2.5 ${checkingCredits ? 'animate-spin' : ''}`} aria-hidden="true" />
                            {checkingCredits ? 'Cek...' : 'Cek Kredit'}
                          </button>
                        )}
                        {activeLoggedFlow && (
                          <button
                            type="button"
                            disabled={loggingOutKind === 'flow'}
                            onClick={() => void handleQuickLogoutAndReopen('flow')}
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                          >
                            <LogOut className="h-2.5 w-2.5" aria-hidden="true" />
                            Logout
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddFlow((v) => !v)}
                      className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-semibold text-[#141413] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Tambah GFlow
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <label htmlFor="select-flow-account" className="sr-only">
                    Pilih Akun Google Flow
                  </label>
                  <select
                    id="select-flow-account"
                    value={selectedFlowId}
                    onChange={(e) => void handleSelectFlowAccount(e.target.value)}
                    className="flex-1 min-w-0 min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                  >
                    <option value="auto">Auto Rotasi Semua Akun Flow Aktif</option>
                    {state.flowAccounts.map((acc) => {
                      const prof = readiness?.flowProfiles.find((p) => p.id === acc.id);
                      const cr =
                        typeof acc.realCreditsRemaining === 'number' ? ` · ${acc.realCreditsRemaining} kredit` : '';
                      const emailTag = acc.email && !acc.email.endsWith('@kantor-ai.id') ? ` (${acc.email})` : '';
                      return (
                        <option key={acc.id} value={acc.id}>
                          {acc.label}
                          {emailTag}
                          {cr}
                          {prof?.hasSession ? ' · Login OK' : ' · Belum Login'}
                        </option>
                      );
                    })}
                  </select>
                  {isRealMode && browserWindowOpen && (
                    <button
                      type="button"
                      disabled={finishingLogin}
                      onClick={() => void handleFinishLoginAndVerify()}
                      className="inline-flex whitespace-nowrap items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${finishingLogin ? 'animate-spin' : ''}`} aria-hidden="true" />
                      {finishingLogin ? 'Menyimpan...' : 'Simpan Login & Tutup Chrome'}
                    </button>
                  )}
                </div>

                {showAddFlow && (
                  <form onSubmit={(e) => void handleAddFlowQuick(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded border border-[#d5cfc4] bg-white p-2 dark:border-[#2d2a26] dark:bg-[#191816]">
                    <input
                      type="text"
                      placeholder="Nama (mis. Flow #02)"
                      value={newFlowLabel}
                      onChange={(e) => setNewFlowLabel(e.target.value)}
                      className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                    />
                    <input
                      type="email"
                      placeholder="Email Gmail (opsional)"
                      value={newFlowEmail}
                      onChange={(e) => setNewFlowEmail(e.target.value)}
                      className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                    />
                    <button
                      type="submit"
                      className="min-h-[30px] rounded bg-[#d94e28] px-3 text-xs font-semibold text-white hover:bg-[#bf401e]"
                    >
                      Simpan GFlow
                    </button>
                  </form>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#57544e] dark:text-[#a39e94]">
                  <span>
                    {!isRealMode
                      ? 'Mode Simulasi'
                      : activeLoggedFlow
                      ? isFlowOut
                        ? 'Kredit Flow Habis'
                        : isFlowLow
                        ? 'Kredit Flow Hampir Habis'
                        : 'Siap membuat video'
                      : 'Belum login Chrome'}
                  </span>
                  {(showEmail || primaryFlow?.creditResetLabel) && (
                    <span>
                      · {showEmail}
                      {showEmail && primaryFlow?.creditResetLabel ? ' · ' : ''}
                      {primaryFlow?.creditResetLabel}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* KARTU 2: AKUN TIKTOK */}
          {(() => {
            const activeTiktokLoggedIn = Boolean(activeTiktokProf?.hasSession);
            return (
              <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {activeTiktokLoggedIn ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                    )}
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      B. Akun TikTok ({tiktokAccounts.length})
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                        activeTiktokLoggedIn
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {activeTiktokLoggedIn ? 'Chrome Siap' : 'Belum Login'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={openingBrowser}
                      onClick={() => void handleQuickLogin('tiktok')}
                      className="whitespace-nowrap rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                    >
                      {openingBrowser ? 'Membuka...' : activeTiktokLoggedIn ? 'Buka Chrome TikTok' : 'Login Chrome TikTok'}
                    </button>
                    {activeTiktokAcc && (
                      <button
                        type="button"
                        disabled={checkingTiktokHandle}
                        onClick={() => void handleCheckTiktokUsername()}
                        className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-medium text-[#57544e] hover:border-[#d94e28] hover:text-[#d94e28] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
                      >
                        <RefreshCw className={`h-2.5 w-2.5 ${checkingTiktokHandle ? 'animate-spin' : ''}`} aria-hidden="true" />
                        {checkingTiktokHandle ? 'Cek...' : activeTiktokLoggedIn ? 'Cek Username' : 'Cek Sesi'}
                      </button>
                    )}
                    {activeTiktokLoggedIn && (
                      <button
                        type="button"
                        disabled={loggingOutKind === 'tiktok'}
                        onClick={() => void handleQuickLogoutAndReopen('tiktok')}
                        className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                      >
                        <LogOut className="h-2.5 w-2.5" aria-hidden="true" />
                        Logout
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddTiktok((v) => !v)}
                      className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-semibold text-[#141413] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Tambah TikTok
                    </button>
                  </div>
                </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label htmlFor="select-tiktok-account" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                  Akun TikTok (untuk riset etalase):
                </label>
                <select
                  id="select-tiktok-account"
                  value={selectedTiktokId}
                  onChange={(e) => void handleSelectTiktokAccount(e.target.value)}
                  className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  {tiktokAccounts.map((acc) => {
                    const prof = readiness?.tiktokProfiles.find((p) => p.id === acc.id);
                    return (
                      <option key={acc.id} value={acc.id}>
                        {acc.handle} {prof?.hasSession ? '(Chrome Siap)' : '(Belum Login)'}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="select-telegram-group" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                  Kirim hasil ke Grup / Chat Telegram:
                </label>
                <select
                  id="select-telegram-group"
                  value={selectedTgGroupId}
                  onChange={(e) => void handleSelectTelegramGroupForActiveAccount(e.target.value)}
                  className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  <option value="">
                    {resolvedTgLabel
                      ? resolvedTgLabel
                      : tgAuthMode === 'telegram_web'
                      ? 'Saved Messages (Pesan Tersimpan)'
                      : '-- Pilih / Tambah Grup Tele --'}
                  </option>
                  {telegramGroups.map((grp) => (
                    <option key={grp.id} value={grp.id}>
                      {grp.label} ({grp.chatId}{grp.topicId ? ` #${grp.topicId}` : ''})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {showAddTiktok && (
              <form onSubmit={(e) => void handleAddTiktokQuick(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded border border-[#d5cfc4] bg-white p-2 dark:border-[#2d2a26] dark:bg-[#191816]">
                <input
                  type="text"
                  placeholder="@akun.tiktok.baru"
                  value={newTiktokHandle}
                  onChange={(e) => setNewTiktokHandle(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                />
                <select
                  value={newTiktokGroupId}
                  onChange={(e) => setNewTiktokGroupId(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                >
                  <option value="">Pilih Grup Tele (opsional)</option>
                  {telegramGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="min-h-[30px] rounded bg-[#d94e28] px-3 text-xs font-semibold text-white hover:bg-[#bf401e]"
                >
                  Simpan Akun
                </button>
              </form>
            )}

                {activeTiktokLoggedIn && activeTiktokAcc && (
                  <div className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
                    {['@racun.tech.harian', '@spill.hemat.id', '@tiktok.belum.login'].includes(activeTiktokAcc.handle)
                      ? 'Sesi TikTok aktif — klik "Cek Username" untuk menampilkan @username asli akun Anda.'
                      : `Username TikTok aktif: ${activeTiktokAcc.handle}`}
                  </div>
                )}
              </div>
            );
          })()}

          {/* KARTU 3: AKUN TELEGRAM MULTI-USER */}
          <div className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {telegramReady ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                )}
                <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                  C. Akun Telegram Pengirim ({telegramAccounts.length})
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                    telegramReady
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {telegramReady
                    ? tgAuthMode === 'bot_token'
                      ? 'Bot Siap'
                      : 'Chrome QR Siap'
                    : tgAuthMode === 'bot_token'
                    ? 'Isi Token Bot'
                    : 'Belum Scan QR'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded border border-[#e2ddd3] bg-white p-0.5 text-[11px] dark:border-[#2d2a26] dark:bg-[#191816]">
                  <button
                    type="button"
                    disabled={tgBusy !== null || !backendSupportsMultiTg}
                    onClick={() => void handleSwitchTelegramAccMode('telegram_web')}
                    className={`whitespace-nowrap rounded px-2 py-0.5 font-semibold transition ${
                      tgAuthMode === 'telegram_web'
                        ? 'bg-[#d94e28] text-white'
                        : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94]'
                    }`}
                  >
                    Chrome QR
                  </button>
                  <button
                    type="button"
                    disabled={tgBusy !== null || !backendSupportsMultiTg}
                    onClick={() => void handleSwitchTelegramAccMode('bot_token')}
                    className={`whitespace-nowrap rounded px-2 py-0.5 font-semibold transition ${
                      tgAuthMode === 'bot_token'
                        ? 'bg-[#141413] text-white dark:bg-[#f4f2ed] dark:text-[#111110]'
                        : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94]'
                    }`}
                  >
                    Bot Token
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddTgAcc((v) => !v)}
                  className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-semibold text-[#141413] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Tambah Tele
                </button>
                {telegramAccounts.length > 1 && activeTgAcc && (
                  <button
                    type="button"
                    title={`Hapus akun Telegram ${activeTgAcc.label}`}
                    onClick={() => void handleDeleteTelegramAccountQuick(activeTgAcc.id, activeTgAcc.label)}
                    className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded border border-[#e2ddd3] bg-white text-[#57544e] hover:border-rose-500 hover:text-rose-600 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <label htmlFor="select-telegram-account" className="sr-only">
                Pilih Akun Telegram Pengirim
              </label>
              <select
                id="select-telegram-account"
                value={selectedTgAccId}
                onChange={(e) => void handleSelectTelegramAccount(e.target.value)}
                className="flex-1 min-w-0 min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
              >
                {telegramAccounts.length === 0 ? (
                  <option value="">Belum ada akun Telegram (restart START-KANTOR-AI.bat)</option>
                ) : (
                  telegramAccounts.map((acc) => {
                    const prof = readiness?.telegramProfiles?.find((p) => p.id === acc.id);
                    const modeTxt = acc.authMode === 'bot_token' ? 'Bot API' : 'Chrome QR';
                    const readyTxt =
                      acc.authMode === 'bot_token'
                        ? acc.botToken || prof?.hasBotToken
                          ? 'Siap'
                          : 'Isi Token'
                        : prof?.telegramLoggedIn
                        ? 'Login OK'
                        : 'Belum Scan';
                    return (
                      <option key={acc.id} value={acc.id}>
                        {acc.label} · {modeTxt} ({readyTxt})
                      </option>
                    );
                  })
                )}
              </select>

              {tgAuthMode === 'bot_token' ? (
                <div className="flex flex-1 gap-1.5">
                  <input
                    type="password"
                    aria-label="Telegram Bot Token"
                    placeholder="Token Bot @BotFather (mis. 123456:ABC...)"
                    value={tgTokenInput}
                    onChange={(e) => setTgTokenInput(e.target.value)}
                    className="min-w-0 flex-1 min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#191816]"
                  />
                  <button
                    type="button"
                    disabled={tgBusy !== null}
                    onClick={() => void handleSaveTelegramBotToken()}
                    className="min-h-[34px] whitespace-nowrap rounded bg-[#141413] px-3 text-xs font-semibold text-white hover:bg-[#2a2723] disabled:opacity-50 dark:bg-[#f4f2ed] dark:text-[#111110]"
                  >
                    {tgBusy === 'save-token' ? '...' : 'Simpan'}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={openingBrowser || !backendSupportsMultiTg}
                    onClick={() => void handleQuickLogin('telegram')}
                    className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                      activeTgProf?.telegramLoggedIn
                        ? 'border border-[#e2ddd3] bg-white text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]'
                        : 'bg-[#d94e28] text-white hover:bg-[#bf401e]'
                    }`}
                  >
                    {openingBrowser
                      ? 'Membuka...'
                      : activeTgProf?.telegramLoggedIn
                      ? 'Buka Chrome Tele'
                      : 'Login Chrome Tele (Scan QR)'}
                  </button>
                  {activeTgProf?.telegramLoggedIn && (
                    <button
                      type="button"
                      disabled={loggingOutKind === 'telegram'}
                      onClick={() => void handleQuickLogoutAndReopen('telegram')}
                      className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                    >
                      <LogOut className="h-3 w-3" aria-hidden="true" />
                      Logout
                    </button>
                  )}
                </div>
              )}
            </div>

            {showAddTgAcc && (
              <form
                onSubmit={(e) => void handleAddTelegramAccountQuick(e)}
                className="grid grid-cols-1 sm:grid-cols-4 gap-1.5 rounded border border-[#d5cfc4] bg-white p-2 dark:border-[#2d2a26] dark:bg-[#191816]"
              >
                <input
                  type="text"
                  placeholder="Nama Akun (mis. Tele Ali)"
                  value={newTgAccLabel}
                  onChange={(e) => setNewTgAccLabel(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                />
                <select
                  aria-label="Cara login akun Telegram baru"
                  value={newTgAccMode}
                  onChange={(e) => setNewTgAccMode(e.target.value as 'telegram_web' | 'bot_token')}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                >
                  <option value="telegram_web">Chrome Scan QR</option>
                  <option value="bot_token">Bot Token (@BotFather)</option>
                </select>
                {newTgAccMode === 'bot_token' ? (
                  <input
                    type="password"
                    placeholder="Bot Token 123456:ABC..."
                    value={newTgAccToken}
                    onChange={(e) => setNewTgAccToken(e.target.value)}
                    className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
                  />
                ) : (
                  <input
                    type="text"
                    placeholder="Target default (Saved Messages)"
                    value={newTgAccTarget}
                    onChange={(e) => setNewTgAccTarget(e.target.value)}
                    className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                  />
                )}
                <button
                  type="submit"
                  disabled={tgBusy !== null}
                  className="min-h-[30px] rounded bg-[#d94e28] px-3 text-xs font-semibold text-white hover:bg-[#bf401e]"
                >
                  Simpan Akun
                </button>
              </form>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={tgBusy !== null || !backendSupportsMultiTg}
                  onClick={() => void handleDiscoverTelegramGroups()}
                  className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:border-[#d94e28] disabled:opacity-50 dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  <RefreshCw className={`h-3 w-3 ${tgBusy === 'discover' ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {tgBusy === 'discover' ? 'Mendeteksi...' : 'Deteksi Grup'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddTgGroup((v) => !v)}
                  className="inline-flex whitespace-nowrap items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Tambah Grup Manual
                </button>
                <button
                  type="button"
                  disabled={tgBusy !== null || !backendSupportsMultiTg || (!resolvedTgChatId && tgAuthMode === 'bot_token')}
                  onClick={() => void handleTestTelegram()}
                  className="inline-flex whitespace-nowrap items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Send className="h-3 w-3" aria-hidden="true" />
                  {tgBusy === 'test' ? 'Mengirim...' : 'Test Kirim'}
                </button>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-[#57544e] dark:text-[#a39e94] cursor-pointer">
                <input
                  type="checkbox"
                  checked={state.config.telegramSendAsDocument !== false}
                  onChange={(e) =>
                    void apiRequest('/api/config', {
                      method: 'PATCH',
                      body: JSON.stringify({ telegramSendAsDocument: e.target.checked }),
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#d94e28]"
                />
                Kirim Video Dokumen Max Resolusi (tanpa kompresi · terpisah Caption & ID)
              </label>
            </div>

            {showAddTgGroup && (
              <form
                onSubmit={(e) => void handleAddTelegramGroupQuick(e)}
                className="grid grid-cols-1 sm:grid-cols-4 gap-1.5 rounded border border-[#d5cfc4] bg-white p-2 dark:border-[#2d2a26] dark:bg-[#191816]"
              >
                <input
                  type="text"
                  placeholder="Label Grup (mis. Tim A)"
                  value={newTgLabel}
                  onChange={(e) => setNewTgLabel(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
                />
                <input
                  type="text"
                  placeholder={
                    tgAuthMode === 'bot_token'
                      ? 'Chat ID (-100...)'
                      : 'Nama Grup / Saved Messages'
                  }
                  value={newTgChatId}
                  onChange={(e) => setNewTgChatId(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
                />
                <input
                  type="text"
                  placeholder="Topic ID (opsional)"
                  value={newTgTopicId}
                  onChange={(e) => setNewTgTopicId(e.target.value)}
                  className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
                />
                <button
                  type="submit"
                  disabled={tgBusy !== null}
                  className="min-h-[30px] rounded bg-[#d94e28] px-3 text-xs font-semibold text-white hover:bg-[#bf401e]"
                >
                  Simpan &amp; Pasang
                </button>
              </form>
            )}
          </div>

          {/* KARTU 4: FOTO MODEL CEWEK (STRIP HORIZONTAL RINGKAS) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2.5 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="h-12 w-10 shrink-0 overflow-hidden rounded border border-[#e2ddd3] bg-white dark:border-[#2d2a26] flex items-center justify-center">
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
                <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                  D. Foto Model Cewek (Referensi Wajah #1)
                </div>
                <p className="text-[11px] text-[#57544e] dark:text-[#a39e94] truncate">
                  {state.config.defaultModelDescription || 'Mengunci wajah & tampilan model saat dibuat di Google Flow.'}
                </p>
              </div>
            </div>
            <label
              htmlFor="simple-model-upload"
              className="shrink-0 cursor-pointer rounded border border-[#e2ddd3] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#d94e28] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816]"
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
                  onClick={() => handleSelectNiche(n.id)}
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

          {isTelegramDelivery ? (
            <div className="rounded-md border border-emerald-600/35 bg-emerald-500/10 px-3 py-2 text-xs text-[#141413] dark:text-[#f4f2ed]">
              <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                Mode Kirim: Telegram Only (Tanpa Auto-Upload TikTok)
              </div>
              <div className="mt-0.5 text-[11px] text-[#57544e] dark:text-[#d6d2c9]">
                Flow: <strong>{activeFlowAcc?.label || 'Auto Pool'}</strong> → Akun:{' '}
                <strong>{activeTiktokAcc?.handle || '@tiktok'}</strong> → Grup Tele:{' '}
                <strong>{resolvedTgLabel || 'Belum diatur'}</strong>
              </div>
            </div>
          ) : (
            <>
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
            </>
          )}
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
                {isTelegramDelivery
                  ? sourceMode === 'custom_product' && (prodName.trim() || prodUrl.trim() || productImg)
                    ? `Buat & Kirim ke Telegram (${batchCount} Video)`
                    : `Mulai Riset & Kirim ke Telegram (${batchCount} Video)`
                  : sourceMode === 'custom_product' && (prodName.trim() || prodUrl.trim() || productImg)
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
            <div className="flex shrink-0 items-center gap-2">
              {(activeJob.videoFilePath || activeJob.videoUrl) && (
                <button
                  type="button"
                  disabled={Boolean(resendingJobId)}
                  onClick={() => handleResendJobToTelegram(activeJob.id)}
                  className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {resendingJobId === activeJob.id ? 'Mengirim ke Telegram...' : 'Kirim Ulang ke Telegram'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onGoToTab('koneksi')}
                className="rounded bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
              >
                Cek Akun
              </button>
            </div>
          </div>
        )}
      </section>

      {/* DAFTAR PRODUK REAL DARI RISET TIKTOK */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
                Produk Laris Hasil Riset TikTok ({realResearchedProducts.length}
                {selectedNiche ? ` / ${allRealResearchedProducts.length}` : ''})
              </h3>
              {selectedNiche && (
                <span className="inline-flex items-center gap-1 rounded bg-[#141413] px-2 py-0.5 text-[10px] font-semibold text-white dark:bg-[#f4f2ed] dark:text-[#111110]">
                  Filter: {activeNichePreset?.label || selectedNiche}
                  <button
                    type="button"
                    onClick={() => handleSelectNiche('')}
                    className="ml-1 underline opacity-80 hover:opacity-100"
                  >
                    Semua
                  </button>
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Prioritas tren 7 hari naik (hijau), pertumbuhan &gt; jumlah kreator, &amp; produk baru. Centang nomor produk yang ingin diedit saja (mis. #1, #3, #5).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {visibleResearchedProducts.length > 0 && (
              <button
                type="button"
                onClick={handleToggleSelectAllVisible}
                className="rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-[11px] font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
              >
                {visibleResearchedProducts.length > 0 &&
                visibleResearchedProducts.every((p) => selectedResearchIds.includes(p.id))
                  ? 'Batal Pilih Semua'
                  : `Pilih Semua (${visibleResearchedProducts.length})`}
              </button>
            )}
            {realResearchedProducts.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllResearch((prev) => !prev)}
                className="rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-[11px] font-medium text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94]"
              >
                {showAllResearch ? 'Ringkas (6)' : `Lihat Lainnya (${Math.min(18, realResearchedProducts.length)})`}
              </button>
            )}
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
        </div>

        {selectionNotice && (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              selectionNotice.type === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            {selectionNotice.text}
          </div>
        )}

        {selectedVisibleItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#d94e28]/50 bg-[#d94e28]/10 px-3 py-2">
            <div className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              Terpilih <strong>{selectedVisibleItems.length} produk</strong>:{' '}
              <span className="font-mono font-semibold text-[#d94e28]">
                {selectedVisibleItems.map((item) => `#${item.num}`).join(', ')}
              </span>{' '}
              <span className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
                (hanya nomor ini yang akan dibuat{' '}
                {isTelegramDelivery ? '& dikirim ke Telegram' : '& diupload'})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedResearchIds([])}
                className="rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-medium text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
              >
                Reset
              </button>
              <button
                type="button"
                disabled={runningSelected || runningSingle || state.isRunningBatch}
                onClick={() => void handleRunSelectedProducts()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1 text-xs font-semibold text-white hover:bg-[#bf401e] disabled:opacity-50 transition"
              >
                <Play className="h-3 w-3" aria-hidden="true" />
                {runningSelected
                  ? 'Memulai...'
                  : state.isRunningBatch
                  ? 'Batch Sedang Jalan'
                  : `Buat ${selectedVisibleItems.length} Video Terpilih (${selectedVisibleItems
                      .map((item) => `#${item.num}`)
                      .join(', ')})`}
              </button>
            </div>
          </div>
        )}

        {realResearchedProducts.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5">
            {visibleResearchedProducts.map((prod, idx) => {
              const isSelected = selectedResearchIds.includes(prod.id);
              const itemNumber = idx + 1;
              return (
              <div
                key={prod.id}
                className={`flex items-start justify-between gap-3 rounded-md border p-2.5 transition ${
                  isSelected
                    ? 'border-[#d94e28] bg-[#d94e28]/5 dark:bg-[#d94e28]/10'
                    : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <label className="mt-0.5 flex flex-col items-center gap-1 cursor-pointer select-none shrink-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleResearchSelection(prod.id)}
                      aria-label={`Pilih produk #${itemNumber} ${prod.productName}`}
                      className="h-4 w-4 rounded border-[#d5cfc4] accent-[#d94e28] cursor-pointer"
                    />
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        isSelected
                          ? 'bg-[#d94e28] text-white'
                          : 'bg-[#e2ddd3]/80 text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]'
                      }`}
                    >
                      #{itemNumber}
                    </span>
                  </label>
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
                      {prod.weeklyTrendStatus === 'green_rising' && (
                        <span className="rounded bg-emerald-600/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200">
                          7h Hijau · Permintaan &gt; Kreator
                        </span>
                      )}
                      {prod.isSaturated && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                          Saturasi Tinggi
                        </span>
                      )}
                      {(prod.promotionCount ?? 0) > 0 && (
                        <span className="rounded bg-[#efece5] px-1.5 py-0.5 text-[10px] font-medium text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]">
                          Sudah Dibuat ({prod.promotionCount}x)
                        </span>
                      )}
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
                      {typeof prod.creatorCompetitionCount === 'number' && prod.creatorCompetitionCount > 0 && (
                        <span>· {prod.creatorCompetitionCount} kompetitor pasar</span>
                      )}
                      <span>· Performa {prod.weeklyGrowthScore ?? prod.trendScore}/100</span>
                    </div>
                    {(prod.weeklyGrowthLabel || prod.potentialReason) && (
                      <p className="text-[11px] leading-snug text-[#57544e] dark:text-[#a39e94] break-words">
                        {prod.weeklyGrowthLabel ? `${prod.weeklyGrowthLabel} — ` : ''}
                        {prod.potentialReason || ''}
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
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-[#d5cfc4] bg-[#f6f4ef] p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]">
            <span>
              {selectedNiche ? (
                <>
                  Belum ada produk kategori{' '}
                  <strong>{activeNichePreset?.label || selectedNiche}</strong> di daftar riset tersimpan.
                </>
              ) : (
                <>
                  Belum ada data riset TikTok tersimpan. Klik <strong>Cari Produk Laris Sekarang</strong> atau langsung tekan tombol{' '}
                  <strong>Mulai Riset &amp; Upload Otomatis</strong>.
                </>
              )}
            </span>
            {selectedNiche && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={researching}
                  onClick={() => void handleRunRealResearch(selectedNiche)}
                  className="rounded bg-[#d94e28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#bf401e] disabled:opacity-50"
                >
                  Cari Produk {activeNichePreset?.label || selectedNiche} Sekarang
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNiche('')}
                  className="rounded border border-[#d5cfc4] px-2.5 py-1 text-[11px] font-medium hover:text-[#141413] dark:border-[#2d2a26]"
                >
                  Lihat Semua Kategori
                </button>
              </div>
            )}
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
                        {job.uploadRemoteStatus === 'SENT_TO_TELEGRAM'
                          ? `Telegram + ID Keranjang${job.telegramGroupLabel ? ` (${job.telegramGroupLabel})` : ''}`
                          : 'Keranjang Kuning Tertaut'}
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
            Belum ada video yang selesai. Klik tombol{' '}
            <strong>
              {isTelegramDelivery
                ? 'Mulai Riset & Kirim ke Telegram'
                : 'Mulai Riset & Upload Otomatis'}
            </strong>{' '}
            di atas.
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
