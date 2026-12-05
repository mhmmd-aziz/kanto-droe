import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AgentId, VideoJob, WorkerNodeId } from '../shared/types';
import { useOfficeSocket } from './lib/api';
import { Office3DCanvas, type CameraFocusTarget } from './components/Office3DCanvas';
import { TopCommandBar } from './components/TopCommandBar';
import { OverviewTab } from './components/OverviewTab';
import { ConnectionsTab } from './components/ConnectionsTab';
import { AgentsBrainTab } from './components/AgentsBrainTab';
import { SkillsStoryboardTab } from './components/SkillsStoryboardTab';
import { QueueAnalyticsTab } from './components/QueueAnalyticsTab';
import { OrchestrationTab } from './components/OrchestrationTab';
import { WorkerChatTab } from './components/WorkerChatTab';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { apiRequest } from './lib/api';
import {
  Activity,
  Building2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Loader2,
  MessageSquare,
  Sliders,
  X,
} from 'lucide-react';

type AdminTabId = 'mulai' | 'koneksi' | 'obrolan' | 'lainnya';
type AdvancedSubTabId = 'analytics' | 'agents' | 'skills' | 'orchestration';
export type StudioTheme = 'light' | 'dark';
export type ViewMode = '3d' | 'split' | 'admin';

function getViewModeFromPath(): ViewMode {
  if (typeof window === 'undefined') return 'split';
  const p = window.location.pathname.toLowerCase();
  const h = window.location.hash.toLowerCase();
  if (p.startsWith('/admin') || h.startsWith('#/admin')) return 'admin';
  if (p.startsWith('/3d') || h.startsWith('#/3d')) return '3d';
  return 'split';
}

export function App() {
  const { state, latestEvent, wsConnected, error, refreshState } = useOfficeSocket();
  const [activeTab, setActiveTab] = useState<AdminTabId>('mulai');
  const [advancedSubTab, setAdvancedSubTab] = useState<AdvancedSubTabId>('analytics');
  const [selectedNode, setSelectedNode] = useState<CameraFocusTarget>('overview');
  const [selectedWorkerId, setSelectedWorkerId] = useState<WorkerNodeId>('reminder-floor1');
  const [focusedAgent, setFocusedAgent] = useState<AgentId>('editor');
  const [inspectedJob, setInspectedJob] = useState<VideoJob | null>(null);
  const [playingVideoJob, setPlayingVideoJob] = useState<VideoJob | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(getViewModeFromPath);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null);

  const [theme, setTheme] = useState<StudioTheme>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('kantor-ai-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    }
    return 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('kantor-ai-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onPopState = () => {
      setViewMode(getViewModeFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Prevent root document or overflow-hidden shells from getting trapped scrolled past header
  useEffect(() => {
    const lockTop = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement.scrollTop !== 0) {
        document.documentElement.scrollTop = 0;
      }
      if (document.body.scrollTop !== 0) {
        document.body.scrollTop = 0;
      }
    };
    lockTop();
    window.addEventListener('scroll', lockTop, { passive: true });
    return () => window.removeEventListener('scroll', lockTop);
  }, [activeTab, viewMode]);

  // R-26 / R-32: Escape closes mobile admin drawer
  useEffect(() => {
    if (!mobileNavOpen) return;
    mobileCloseBtnRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  const handleChangeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    const targetPath = mode === 'admin' ? '/admin' : mode === '3d' ? '/3d' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  };

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleSelect3DNode = (target: CameraFocusTarget) => {
    setSelectedNode(target);
    if (target === 'analisis' || target === 'editor' || target === 'upload' || target === 'manajer') {
      setFocusedAgent(target);
      if (viewMode === '3d') {
        handleChangeViewMode('split');
      }
      if (activeTab !== 'mulai') {
        setActiveTab('lainnya');
        setAdvancedSubTab('agents');
      }
    } else if (target === 'flow_pool') {
      if (viewMode === '3d') {
        handleChangeViewMode('split');
      }
      setActiveTab('koneksi');
    }
  };

  const handleSelectWorkerToChat = (workerId: WorkerNodeId) => {
    setSelectedWorkerId(workerId);
    if (workerId.includes('analisis')) setFocusedAgent('analisis');
    else if (workerId.includes('editor')) setFocusedAgent('editor');
    else if (workerId.includes('upload')) setFocusedAgent('upload');
    else if (workerId.includes('manajer')) setFocusedAgent('manajer');
    if (viewMode === '3d') {
      handleChangeViewMode('split');
    }
    setActiveTab('obrolan');
  };

  const handleInspectJob = (job: VideoJob) => {
    setInspectedJob(job);
    if (viewMode === '3d') {
      handleChangeViewMode('split');
    }
    setActiveTab('lainnya');
    setAdvancedSubTab('skills');
  };

  const handlePlayVideoById = (jobId?: string) => {
    if (!state) return;
    const found =
      (jobId ? state.jobs.find((j) => j.id === jobId) : null) ??
      state.jobs.find((j) => j.status === 'completed' && (j.videoUrl || j.storyboard.length > 0)) ??
      state.jobs.find((j) => j.storyboard.length > 0) ??
      null;
    if (found) {
      setPlayingVideoJob(found);
    }
  };

  const isSimpleMode = (state?.config?.uiExperienceMode ?? 'simple') !== 'pro';

  useEffect(() => {
    if (isSimpleMode && activeTab === 'lainnya') {
      setActiveTab('mulai');
    }
  }, [isSimpleMode, activeTab]);

  // R-27: Explicit Loading and Error states with actionable retry
  if (!state) {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 overflow-clip bg-[#f6f4ef] text-[#141413] dark:bg-[#111110] dark:text-[#f4f2ed] px-4">
        <Loader2 className="h-6 w-6 animate-spin text-[#d94e28]" aria-hidden="true" />
        <div className="text-center space-y-1">
          <p className="text-sm font-medium">Menghubungkan ke server Kantor AI (port 3001)...</p>
          {error && (
            <div className="mt-2 space-y-2">
              <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                Koneksi gagal: {error}. Pastikan server backend berjalan (npm run dev / npm start).
              </p>
              <button
                type="button"
                onClick={() => void refreshState()}
                className="rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e]"
              >
                Coba Hubungkan Ulang
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{ id: AdminTabId; label: string; icon: ReactNode }>;
  }> = isSimpleMode
    ? [
        {
          groupLabel: 'Studio Otomatis',
          items: [
            { id: 'mulai', label: 'Mulai Otomatis', icon: <Activity className="h-4 w-4 shrink-0" aria-hidden="true" /> },
            { id: 'koneksi', label: 'Akun & Login', icon: <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" /> },
            { id: 'obrolan', label: 'Chat Tim AI', icon: <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" /> },
          ],
        },
      ]
    : [
        {
          groupLabel: 'Utama',
          items: [
            { id: 'mulai', label: 'Mulai & Video', icon: <Activity className="h-4 w-4 shrink-0" aria-hidden="true" /> },
            { id: 'koneksi', label: 'MCP & Akun', icon: <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" /> },
            { id: 'obrolan', label: 'Obrolan Tim', icon: <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" /> },
          ],
        },
        {
          groupLabel: 'Pengaturan',
          items: [
            { id: 'lainnya', label: 'Otak & Log', icon: <Sliders className="h-4 w-4 shrink-0" aria-hidden="true" /> },
          ],
        },
      ];

  const allTabs = navGroups.flatMap((g) => g.items);

  const renderAdminContent = () => (
    <>
      {activeTab === 'mulai' && (
        <OverviewTab
          state={state}
          onGoToTab={setActiveTab}
          onInspectJob={handleInspectJob}
          onPlayVideo={setPlayingVideoJob}
          onChatWithWorker={handleSelectWorkerToChat}
        />
      )}
      {activeTab === 'koneksi' && <ConnectionsTab state={state} />}
      {activeTab === 'obrolan' && (
        <WorkerChatTab
          state={state}
          selectedWorkerId={selectedWorkerId}
          onSelectWorker={setSelectedWorkerId}
        />
      )}
      {activeTab === 'lainnya' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e2ddd3] pb-3 dark:border-[#2d2a26]">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['analytics', 'Antrean & Biaya'],
                  ['agents', 'Model AI & Prompt'],
                  ['skills', 'Skill 12-Panel'],
                  ['orchestration', 'Developer Blueprints'],
                ] as Array<[AdvancedSubTabId, string]>
              ).map(([subId, label]) => (
                <button
                  key={subId}
                  type="button"
                  onClick={() => setAdvancedSubTab(subId)}
                  className={`min-h-[32px] rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    advancedSubTab === subId
                      ? 'border-[#d94e28] bg-[#d94e28] text-white'
                      : 'border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-md border border-[#e2ddd3] bg-white p-0.5 text-xs dark:border-[#2d2a26] dark:bg-[#191816]">
              <span className="px-1.5 text-[11px] text-[#57544e] dark:text-[#a39e94]">Speed Sim:</span>
              {([1, 5, 20, 60] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() =>
                    void apiRequest('/api/config', {
                      method: 'PATCH',
                      body: JSON.stringify({ simSpeed: sp }),
                    })
                  }
                  className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                    state.config.simSpeed === sp
                      ? 'bg-[#efece5] text-[#141413] font-semibold dark:bg-[#2a2723] dark:text-[#f4f2ed]'
                      : 'text-[#57544e] dark:text-[#a39e94]'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>

          {advancedSubTab === 'analytics' && (
            <QueueAnalyticsTab
              state={state}
              onInspectJob={handleInspectJob}
              onPlayVideo={setPlayingVideoJob}
            />
          )}
          {advancedSubTab === 'agents' && (
            <AgentsBrainTab
              state={state}
              focusedAgent={focusedAgent}
              onSelectAgent={(id) => {
                setFocusedAgent(id);
                setSelectedNode(id);
              }}
            />
          )}
          {advancedSubTab === 'skills' && (
            <SkillsStoryboardTab
              state={state}
              inspectedJob={inspectedJob}
              onSelectJob={setInspectedJob}
              onPlayVideo={setPlayingVideoJob}
            />
          )}
          {advancedSubTab === 'orchestration' && <OrchestrationTab state={state} />}
        </div>
      )}
    </>
  );

  return (
    <div
      onScroll={(e) => {
        if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
      }}
      className="flex h-dvh w-full flex-col overflow-clip bg-[#f6f4ef] text-[#141413] dark:bg-[#111110] dark:text-[#f4f2ed]"
    >
      <TopCommandBar
        state={state}
        wsConnected={wsConnected}
        viewMode={viewMode}
        onChangeViewMode={handleChangeViewMode}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenMobileNav={() => setMobileNavOpen(true)}
      />

      {viewMode === 'admin' ? (
        <main
          onScroll={(e) => {
            if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
          }}
          className="flex flex-1 min-h-0 overflow-clip"
        >
          {/* Desktop Designed Sidebar Shell (with working collapse + active marker) */}
          <aside
            className={`hidden md:flex shrink-0 flex-col justify-between border-r border-[#e2ddd3] bg-white transition-all duration-200 dark:border-[#2d2a26] dark:bg-[#191816] ${
              sidebarCollapsed ? 'w-16 p-2' : 'w-60 p-4'
            }`}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between px-1">
                {!sidebarCollapsed && (
                  <span className="text-xs font-semibold text-[#57544e] dark:text-[#a39e94]">
                    Konsol Admin
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={!sidebarCollapsed}
                  aria-label={sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
                  onClick={() => setSidebarCollapsed((c) => !c)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#e2ddd3] text-[#57544e] hover:bg-[#efece5] hover:text-[#141413] dark:border-[#2d2a26] dark:text-[#a39e94] dark:hover:bg-[#22201d] dark:hover:text-[#f4f2ed]"
                >
                  {sidebarCollapsed ? (
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              <nav aria-label="Navigasi Admin" className="space-y-4">
                {navGroups.map((grp) => (
                  <div key={grp.groupLabel} className="space-y-1">
                    {!sidebarCollapsed && (
                      <div className="px-2.5 pb-1 text-[11px] font-medium text-[#57544e] dark:text-[#a39e94]">
                        {grp.groupLabel}
                      </div>
                    )}
                    {grp.items.map((tab) => {
                      const isActive = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-label={tab.label}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => setActiveTab(tab.id)}
                          title={sidebarCollapsed ? tab.label : undefined}
                          className={`relative flex min-h-[42px] w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition ${
                            sidebarCollapsed ? 'justify-center' : ''
                          } ${
                            isActive
                              ? 'bg-[#efece5] text-[#141413] font-semibold dark:bg-[#24211d] dark:text-[#f4f2ed]'
                              : 'text-[#57544e] hover:bg-[#f6f4ef] hover:text-[#141413] dark:text-[#a39e94] dark:hover:bg-[#22201d] dark:hover:text-[#f4f2ed]'
                          }`}
                        >
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-[#d94e28]"
                            />
                          )}
                          {tab.icon}
                          {!sidebarCollapsed && <span>{tab.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
            </div>

            <div className="border-t border-[#e2ddd3] pt-3 dark:border-[#2d2a26]">
              <button
                type="button"
                aria-label="Kembali ke Tampilan 3D 2 Lantai"
                onClick={() => handleChangeViewMode('split')}
                className={`flex min-h-[42px] w-full items-center gap-2 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-2 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] ${
                  sidebarCollapsed ? 'justify-center' : ''
                }`}
              >
                <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span>Lihat Kantor 3D</span>}
              </button>
            </div>
          </aside>

          {/* Mobile Drawer Triggered Sheet (R-03, R-26, R-39) */}
          {mobileNavOpen && (
            <div className="fixed inset-0 z-50 flex md:hidden bg-black/50">
              <div className="flex w-72 flex-col justify-between bg-white p-4 dark:bg-[#191816] border-r border-[#e2ddd3] dark:border-[#2d2a26]">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">Menu Admin</span>
                    <button
                      ref={mobileCloseBtnRef}
                      type="button"
                      aria-label="Tutup menu admin"
                      onClick={() => setMobileNavOpen(false)}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-[#e2ddd3] dark:border-[#2d2a26]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <nav aria-label="Menu Mobile Admin" className="space-y-1">
                    {allTabs.map((tab) => {
                      const isActive = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(tab.id);
                            setMobileNavOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium ${
                            isActive
                              ? 'bg-[#efece5] text-[#141413] font-semibold border-l-4 border-[#d94e28] dark:bg-[#24211d] dark:text-[#f4f2ed]'
                              : 'text-[#57544e] dark:text-[#a39e94]'
                          }`}
                        >
                          {tab.icon}
                          {tab.label}
                        </button>
                      );
                    })}
                  </nav>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    handleChangeViewMode('split');
                  }}
                  className="min-h-[44px] w-full rounded-md bg-[#d94e28] px-3 py-2 text-sm font-semibold text-white"
                >
                  Buka Kantor 3D
                </button>
              </div>
              <button
                type="button"
                aria-label="Tutup area luar menu"
                className="flex-1"
                onClick={() => setMobileNavOpen(false)}
              />
            </div>
          )}

          {/* Main Admin Content */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
            <div className="mx-auto max-w-5xl">{renderAdminContent()}</div>
          </div>
        </main>
      ) : (
        <main
          onScroll={(e) => {
            if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
          }}
          className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-clip"
        >
          <section
            aria-label="Kantor Virtual 3D Dua Lantai"
            className={`relative min-h-[260px] overflow-clip transition-all duration-300 ${
              viewMode === '3d'
                ? 'w-full h-full'
                : 'lg:w-[56%] h-[42vh] shrink-0 lg:h-full border-b lg:border-b-0 lg:border-r border-[#e2ddd3] dark:border-[#2d2a26]'
            }`}
          >
            <Office3DCanvas
              state={state}
              latestEvent={latestEvent}
              selectedNode={selectedNode}
              selectedWorkerId={selectedWorkerId}
              onSelectNode={handleSelect3DNode}
              onSelectWorkerToChat={handleSelectWorkerToChat}
              onOpenLatestVideo={handlePlayVideoById}
              theme={theme}
            />
          </section>

          {viewMode === 'split' && (
            <aside className="flex flex-col min-h-0 lg:w-[44%] flex-1 overflow-clip bg-[#f6f4ef] dark:bg-[#111110]">
              <nav
                aria-label="Tab Konsol Admin"
                className="flex items-center gap-4 overflow-x-auto border-b border-[#e2ddd3] bg-white px-5 shrink-0 dark:border-[#2d2a26] dark:bg-[#191816]"
              >
                {allTabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`whitespace-nowrap border-b-2 py-3 text-xs font-medium transition ${
                        isActive
                          ? 'border-[#d94e28] text-[#141413] font-semibold dark:text-[#f4f2ed]'
                          : 'border-transparent text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </nav>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
                {renderAdminContent()}
              </div>
            </aside>
          )}
        </main>
      )}

      <VideoPlayerModal
        job={playingVideoJob}
        onClose={() => setPlayingVideoJob(null)}
      />
    </div>
  );
}

export default App;
