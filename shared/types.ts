export type AgentId = 'analisis' | 'editor' | 'upload' | 'manajer';
export type FloorId = 'tiktok' | 'shopee';
export type WorkerNodeId =
  | 'tiktok-analisis'
  | 'tiktok-editor'
  | 'tiktok-upload'
  | 'tiktok-manajer'
  | 'shopee-analisis'
  | 'shopee-editor'
  | 'shopee-upload'
  | 'shopee-manajer'
  | 'reminder-floor1'
  | 'reminder-floor2';

export interface OfficeReminder {
  id: string;
  severity: 'info' | 'warn' | 'action';
  floor: FloorId | 'all';
  speakerId: WorkerNodeId;
  speakerName: string;
  title: string;
  message: string;
  suggestedAction?: {
    label: string;
    endpoint: string;
    body?: Record<string, unknown>;
  };
  timestamp: string;
  dismissed: boolean;
}

export interface ChatMessage {
  id: string;
  workerId: WorkerNodeId;
  sender: 'user' | 'agent';
  text: string;
  timestamp: string;
  actionExecuted?: string;
}

export type ModelId =
  | 'gemini-2.5-flash'
  | 'gemini-3-flash'
  | 'gemini-2.5-pro'
  | 'claude-3.5-sonnet'
  | 'claude-3.7-sonnet';

export interface ModelSpec {
  id: ModelId;
  name: string;
  provider: 'google' | 'anthropic';
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  dailyEstimate30VideosUsd: [number, number];
  monthlyEstimateUsd: [number, number];
  characteristics: string;
  badge: string;
}

export type AgentRuntimeStatus =
  | 'idle'
  | 'working'
  | 'mcp_call'
  | 'retrying'
  | 'waiting_delay'
  | 'resetting_memory'
  | 'error';

export interface AgentConfig {
  id: AgentId;
  name: string;
  role: string;
  deskLabel: string;
  accentColor: string;
  modelId: ModelId;
  systemPrompt: string;
  skillIds: string[];
  mcpServerIds: string[];
  memoryResetPerCycle: boolean;
  tokenRangeMin: number;
  tokenRangeMax: number;
  status: AgentRuntimeStatus;
  currentTask: string;
  currentContextTokens: number;
  tokensUsedToday: number;
  cyclesCompletedToday: number;
  revisionLoopsToday: number;
}

export interface SkillDefinition {
  id: string;
  name: string;
  category: 'storyboard' | 'subtitle' | 'affiliate' | 'qa';
  description: string;
  tokenFootprint: number;
  content: string;
  updatedAt: string;
}

export type ProductSkillType = 'auto' | 'furniture' | 'bebas';
export type PlatformMode = 'tiktok_only' | 'shopee_only' | 'both';
export type VideoEngineMode = 'simulation' | 'google_veo_api' | 'google_flow_browser';
export type TiktokUploadEngineMode = 'simulation' | 'tiktok_open_api' | 'tiktok_studio_browser';
export type VeoModelId =
  | 'veo-3.1-fast-generate-001'
  | 'veo-3.1-generate-001'
  | 'veo-2.0-generate-001';

export type FlowAccountStatus =
  | 'active'
  | 'rate_limited'
  | 'insufficient_credits'
  | 'cooldown'
  | 'disabled';

export interface GoogleFlowAccount {
  id: string;
  label: string;
  email: string;
  apiKey?: string;
  profileDir?: string;
  dailyLimit: number;
  usedToday: number;
  realCreditsRemaining?: number | null;
  creditResetLabel?: string | null;
  creditCheckedAt?: string | null;
  planTier?: string | null;
  status: FlowAccountStatus;
  cookieHealth: 'valid' | 'expiring' | 'needs_refresh';
  cooldownUntil: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  rotationsToday: number;
}

export type TelegramAuthMode = 'telegram_web' | 'bot_token';

export interface TelegramAccount {
  id: string;
  label: string;
  authMode: TelegramAuthMode;
  profileDir?: string;
  botToken?: string;
  botUsername?: string;
  defaultTarget?: string;
  defaultTopicId?: string;
  sendAsDocument?: boolean;
  enabled: boolean;
  sentToday: number;
  lastSentAt?: string | null;
  lastError?: string | null;
  status: 'ready' | 'needs_login' | 'error' | 'disabled';
}

export interface UploadAccount {
  id: string;
  platform: 'tiktok' | 'shopee';
  handle: string;
  profileDir?: string;
  tiktokAccessToken?: string;
  publishMode?: 'draft' | 'publish';
  telegramAccountId?: string;
  telegramGroupId?: string;
  telegramChatId?: string;
  telegramTopicId?: string;
  telegramGroupLabel?: string;
  enabled: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  maxPerHour: number;
  uploadedToday: number;
  status: 'ready' | 'waiting_jitter' | 'cooldown';
  nextAllowedAt: string | null;
  lastUploadedAt: string | null;
}

export interface TelegramGroupTarget {
  id: string;
  label: string;
  chatId: string;
  targetQuery?: string;
  topicId?: string;
  telegramAccountId?: string;
  chatType?: string;
  createdAt?: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
}

export interface McpServerInfo {
  id: string;
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  scriptPath: string;
  transport: 'stdio' | 'http-bridge';
  connected: boolean;
  lastError?: string | null;
  callsToday: number;
  errorsToday: number;
  avgLatencyMs: number;
  lastCalledAt: string | null;
  tools: McpToolInfo[];
}

export interface StoryboardPanel {
  panel: number;
  timeRange: string;
  visualPrompt: string;
  camera: string;
  dialogue: string;
  subtitleLine: string;
}

export type VideoJobStatus =
  | 'queued'
  | 'analyzing'
  | 'scripting'
  | 'generating_video'
  | 'retrying_flow'
  | 'uploading'
  | 'waiting_delay'
  | 'qa_reset'
  | 'completed'
  | 'failed';

export interface VideoJobLog {
  timestamp: string;
  agent: AgentId | 'system' | 'mcp';
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  payload?: string;
}

export interface VideoJob {
  id: string;
  cycleNumber: number;
  batchIndex?: number;
  batchTotal?: number;
  productName: string;
  category: string;
  sourcePlatform: 'shopee' | 'tiktok';
  targetPlatform: 'tiktok' | 'shopee';
  priceIdr: number;
  commissionPercent: number;
  trendScore: number;
  skillUsed?: 'prompt-affliate-furniture' | '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';
  dimensionsCm?: string;
  productUrl?: string;
  tiktokProductId?: string;
  tiktokShowcaseTitle?: string;
  tiktokShopName?: string;
  tiktokProductQuery?: string;
  productImagePath?: string;
  productImageUrl?: string;
  modelImagePath?: string;
  modelImageUrl?: string;
  videoTitle?: string;
  promptCanvas1?: string;
  captionCanvas2?: string;
  yellowBasketStatus?: 'attached' | 'draft_pending' | 'skipped' | 'not_found';
  yellowBasketDetail?: string;
  requireYellowBasket?: boolean;
  progressPercent?: number;
  progressStageLabel?: string;
  status: VideoJobStatus;
  currentAgent: AgentId | null;
  generationAttempts: number;
  revisionLoops: number;
  flowAccountUsed: string | null;
  uploadAccountUsed: string | null;
  targetFlowAccountId?: string | null;
  targetUploadAccountId?: string | null;
  telegramAccountId?: string | null;
  telegramAccountUsed?: string | null;
  telegramDeliveryEngine?: TelegramAuthMode;
  telegramChatId?: string | null;
  telegramTopicId?: string | null;
  telegramGroupLabel?: string | null;
  telegramMessageId?: string | null;
  uploadDelaySec: number;
  durationSec: number;
  videoUrl: string | null;
  videoFilePath: string | null;
  videoProviderUsed: string | null;
  uploadPublishId: string | null;
  uploadRemoteStatus: string | null;
  tokens: {
    analisis: number;
    editor: number;
    upload: number;
    manajer: number;
    total: number;
  };
  costUsd: number;
  storyboard: StoryboardPanel[];
  caption: string;
  hashtags: string[];
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  logs: VideoJobLog[];
}

export type ProductResearchSource =
  | 'tiktok_showcase'
  | 'tiktok_marketplace'
  | 'tiktok_viral_search'
  | 'tiktok_creative_center'
  | 'manual'
  | 'sample';

export interface ProductSeed {
  id: string;
  productName: string;
  category: string;
  sourcePlatform: 'shopee' | 'tiktok';
  priceIdr: number;
  commissionPercent: number;
  trendScore: number;
  sellingPoints: string[];
  skillType?: ProductSkillType;
  dimensionsCm?: string;
  productUrl?: string;
  tiktokProductId?: string;
  tiktokShowcaseTitle?: string;
  tiktokShopName?: string;
  tiktokProductQuery?: string;
  productImagePath?: string;
  productImageUrl?: string;
  modelImagePath?: string;
  modelImageUrl?: string;
  researchSource?: ProductResearchSource;
  soldCountLabel?: string;
  potentialReason?: string;
  weeklyTrendStatus?: 'green_rising' | 'steady' | 'saturated';
  weeklyGrowthScore?: number;
  weeklyGrowthLabel?: string;
  creatorCompetitionCount?: number;
  demandVsCreatorRatio?: number;
  isSaturated?: boolean;
  promotionCount?: number;
  lastPromotedAt?: string;
  fetchedAt?: string;
}

export type OfficeEventType =
  | 'agent_status'
  | 'packet_transfer'
  | 'mcp_call'
  | 'flow_retry'
  | 'account_rotate'
  | 'upload_jitter'
  | 'memory_reset'
  | 'cycle_complete'
  | 'batch_status'
  | 'state_sync';

export interface OfficeEvent {
  id: string;
  timestamp: string;
  type: OfficeEventType;
  floor?: FloorId;
  fromNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
  toNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
  fromWorkerId?: WorkerNodeId | 'mcp_rack' | 'flow_pool' | 'tiktok_gate' | 'shopee_gate';
  toWorkerId?: WorkerNodeId | 'mcp_rack' | 'flow_pool' | 'tiktok_gate' | 'shopee_gate';
  color?: string;
  label: string;
  detail?: string;
  jobId?: string;
}

export interface OfficeConfig {
  officeName: string;
  targetVideosPerDay: number;
  videoDurationSec: number;
  retryProbability: number; // 0..1 (e.g. 0.45 -> ~1.5x-1.8x avg gens)
  revisionLoopProbability: number; // 0..1
  simSpeed: 1 | 5 | 20 | 60;
  executionMode: 'simulation' | 'live_api';
  platformMode: PlatformMode;
  videoEngine: VideoEngineMode;
  tiktokUploadEngine: TiktokUploadEngineMode;
  deliveryMode?: 'telegram' | 'tiktok_auto';
  telegramBotToken?: string;
  telegramSendAsDocument?: boolean;
  selectedFlowAccountId?: string;
  selectedUploadAccountId?: string;
  selectedTelegramAccountId?: string;
  selectedTelegramGroupId?: string;
  veoModel: VeoModelId;
  tiktokPublishMode: 'draft' | 'publish';
  tiktokPrivacyLevel: 'SELF_ONLY' | 'MUTUAL_FOLLOW_FRIENDS' | 'PUBLIC_TO_EVERYONE';
  tiktokAccessToken: string;
  sharedBrowserProfile: boolean;
  realTimeUploadDelay: boolean;
  fastUploadMode?: boolean;
  requireYellowBasket?: boolean;
  maxSavedUploadedVideos?: number;
  defaultModelImagePath?: string;
  defaultModelImageUrl?: string;
  defaultModelDescription?: string;
  preferredSkillType?: ProductSkillType;
  preferredResearchNiche?: string;
  autoResearchTikTok?: boolean;
  uiExperienceMode?: 'simple' | 'pro';
  lastResearchedAt?: string;
  lastResearchSummary?: string;
  orchestratorFramework: 'built_in' | 'n8n' | 'langgraph' | 'claude_desktop';
  autoResetMemoryPerCycle: boolean;
  antiShadowbanEnabled: boolean;
  idrPerUsd: number;
  geminiApiKey: string;
  anthropicApiKey: string;
}

export interface OfficeDailyMetrics {
  dateKey: string;
  videosCompleted: number;
  videosFailed: number;
  flowGenerationsTotal: number;
  flowRetriesTotal: number;
  flowAccountRotations: number;
  revisionLoopsTotal: number;
  tokensTotal: number;
  tokensByAgent: Record<AgentId, number>;
  costTotalUsd: number;
  memoryResetsCount: number;
  peakContextWindowWithoutResetEstimate: number;
}

export interface OfficeRuntimeState {
  isRunningBatch: boolean;
  isPaused: boolean;
  activeJobId: string | null;
  activeBatchRemaining: number;
  activeBatchTotal?: number;
  activeBatchProcessed?: number;
  batchProgressPercent?: number;
  batchStatusLabel?: string;
  activeFloor: FloorId | null;
  config: OfficeConfig;
  agents: Record<AgentId, AgentConfig>;
  skills: SkillDefinition[];
  flowAccounts: GoogleFlowAccount[];
  uploadAccounts: UploadAccount[];
  telegramAccounts?: TelegramAccount[];
  telegramGroups?: TelegramGroupTarget[];
  mcpServers: McpServerInfo[];
  productCatalog: ProductSeed[];
  jobs: VideoJob[];
  events: OfficeEvent[];
  reminders: OfficeReminder[];
  chatHistory: Record<string, ChatMessage[]>;
  metrics: OfficeDailyMetrics;
  productSnapshots?: Record<string, Array<{ stockNum: number; recordedAt: string }>>;
  researchCursor?: number;
  lastTopProductIds?: string[];
}
