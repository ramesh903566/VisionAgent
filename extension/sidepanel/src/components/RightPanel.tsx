import React, { useState } from 'react';
import {
  Eye,
  ShieldCheck,
  Sparkles,
  Zap,
  CheckCircle2,
  ChevronDown,
  Lock,
  Server,
  X,
  Brain,
} from 'lucide-react';
import {
  ActiveLlmInfo,
  AgentPipelineStage,
  AgentStatus,
  BackendStatus,
  TargetTab,
} from '@/shared/types';

interface RightPanelProps {
  isOpen: boolean;
  onClose: () => void;
  className?: string;
  status: AgentStatus;
  currentStage?: AgentPipelineStage;
  targetTabs: TargetTab[];
  selectedTabId: number | string | null;
  onSelectTargetTab: (tabId: number | string) => void;
  backendStatus?: BackendStatus;
  activeLlm?: ActiveLlmInfo;
  onOpenSettings?: () => void;
  useLiveBackend?: boolean;
  multiStepMode?: boolean;
  onToggleMultiStepMode?: (multiStep: boolean) => void;
}

export const RightPanel: React.FC<RightPanelProps> = ({
  isOpen,
  onClose,
  className = '',
  status,
  currentStage,
  targetTabs,
  selectedTabId,
  onSelectTargetTab,
  backendStatus,
  activeLlm,
  onOpenSettings,
  useLiveBackend = true,
  multiStepMode = true,
  onToggleMultiStepMode,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const selectedTab = targetTabs.find((t) => t.id === selectedTabId);

  const capabilities = [
    {
      id: 'SEE' as AgentPipelineStage,
      name: 'See',
      desc: 'Understand screen visually',
      icon: Eye,
    },
    {
      id: 'PROTECT' as AgentPipelineStage,
      name: 'Protect',
      desc: 'Keep your data private',
      icon: ShieldCheck,
    },
    {
      id: 'REASON' as AgentPipelineStage,
      name: 'Reason',
      desc: 'Plan the next best action',
      icon: Sparkles,
    },
    {
      id: 'ACT' as AgentPipelineStage,
      name: 'Act',
      desc: 'Interact with the browser',
      icon: Zap,
    },
    {
      id: 'VERIFY' as AgentPipelineStage,
      name: 'Verify',
      desc: 'Confirm the result',
      icon: CheckCircle2,
    },
  ];
  const activeStageIndex = capabilities.findIndex(
    (capability) => capability.id === currentStage
  );
  const statusTone = /error|offline|failed/i.test(status)
    ? 'error'
    : status.toLowerCase() === 'ready'
      ? 'ready'
      : 'working';

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label="Agent Inspector Drawer"
        className={`app-drawer-right fixed inset-y-0 right-0 z-40 w-80 max-w-[88vw] h-full bg-[#0d0f15] border-l border-white/[0.06] p-5 flex flex-col justify-between overflow-y-auto transition-transform duration-200 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        } ${className}`}
      >
        <div className="inspector-content w-full max-w-[960px] mx-auto space-y-5">
          {/* Drawer Header */}
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-ivory-100">Agent Inspector</h2>
              <p className="text-[11px] text-ivory-muted/70">
                Runtime, LLM brain &amp; privacy controls
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close agent inspector"
              className="min-h-9 min-w-9 flex items-center justify-center rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Agent Status & Backend Mode */}
          <div>
            <div className="text-[11px] font-semibold text-ivory-muted/70 mb-1.5">
              Agent Status
            </div>

            <span className={`status-pill status-pill-${statusTone}`} role="status">
              <span className="status-pill-dot" aria-hidden="true" />
              {status}
            </span>

            <div className="mt-2.5 p-2.5 rounded-xl bg-[#121620] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-ivory-muted" />
                  <span className="text-[11px] font-semibold text-ivory-200">
                    Backend API
                  </span>
                </div>
                <span
                  className={`status-pill status-pill-${backendStatus?.available
                    ? backendStatus.provider === 'rule'
                      ? 'working'
                      : 'ready'
                    : 'error'}`}
                >
                  <span className="status-pill-dot" aria-hidden="true" />
                  {backendStatus?.available
                    ? backendStatus.provider === 'rule'
                      ? 'Rule Engine'
                      : `${backendStatus.provider}`
                    : 'Offline'}
                </span>
              </div>

              {activeLlm && (
                <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-white/[0.06]">
                  <span className="text-ivory-muted/80 flex items-center gap-1">
                    <Brain className="w-3 h-3" />
                    Active LLM
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings?.();
                    }}
                    className="mono-data text-[#93c5fd] hover:underline truncate max-w-[150px]"
                  >
                    {activeLlm.provider}
                    {activeLlm.model ? ` · ${activeLlm.model}` : ''}
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] text-ivory-muted/70 pt-1.5 border-t border-white/[0.06]">
                <span>Mode</span>
                <span
                  className={`status-pill ${
                    !useLiveBackend
                      ? 'status-pill-muted'
                      : backendStatus?.available
                        ? backendStatus.provider === 'rule'
                          ? 'status-pill-working'
                          : 'status-pill-ready'
                        : 'status-pill-error'
                  }`}
                >
                  <span className="status-pill-dot" aria-hidden="true" />
                  {useLiveBackend
                    ? backendStatus?.provider?.toLowerCase().includes('rule')
                      ? 'Rule Engine'
                      : 'Live Backend'
                    : 'UI Demo / Mock Mode'}
                </span>
              </div>

              {useLiveBackend && (
                <div className="flex items-center justify-between text-[11px] text-ivory-muted/70 pt-1.5 border-t border-white/[0.06]">
                  <span>Orchestrator</span>
                  <button
                    type="button"
                    onClick={() =>
                      onToggleMultiStepMode && onToggleMultiStepMode(!multiStepMode)
                    }
                    title="Toggle between autonomous multi-step planning loop and single-step mode"
                    className={`status-pill transition-colors ${
                      multiStepMode
                        ? 'status-pill-ready'
                        : 'status-pill-muted'
                    }`}
                  >
                    <span className="status-pill-dot" aria-hidden="true" />
                    {multiStepMode ? 'Multi-Step Plan' : 'Single-Step'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Target Tab Selector */}
          <div>
            <div className="text-[11px] font-semibold text-ivory-muted/70 mb-1.5">
              Target Tab
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen(!dropdownOpen)}
                aria-label="Choose target browser tab"
                className="w-full min-h-11 p-2.5 rounded-xl bg-[#121620] border border-white/[0.08] hover:border-white/15 transition-colors text-left flex items-center justify-between group"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-5 h-5 rounded-full flex items-center justify-center shrink-0">
                    <svg className="w-4 h-4" viewBox="0 0 48 48">
                      <circle cx="24" cy="24" r="10" fill="#ffffff" />
                      <circle cx="24" cy="24" r="8" fill="#1a73e8" />
                      <path d="M24 14h18.2a20 20 0 0 0-36.4 0H24z" fill="#ea4335" />
                      <path
                        d="M24 14l-9.1 15.8A20 20 0 0 0 34.6 42.6L43.7 26.8H24z"
                        fill="#fbbc05"
                      />
                      <path
                        d="M5.8 14a20 20 0 0 0 28.8 28.6L24.5 24H14.9L5.8 14z"
                        fill="#34a853"
                      />
                    </svg>
                  </div>

                  <div className="truncate">
                    <div className="text-xs font-medium text-ivory-100 group-hover:text-white truncate flex items-center gap-1.5">
                      {selectedTab ? selectedTab.title : 'No tab selected'}
                      {selectedTab?.isLocked && (
                        <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                      )}
                    </div>
                    <div className="mono-data text-[10px] text-ivory-muted/70 truncate">
                      {selectedTab ? selectedTab.url : 'Select a tab to start'}
                    </div>
                  </div>
                </div>

                <ChevronDown
                  className={`w-3.5 h-3.5 text-ivory-muted/70 transition-transform ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {dropdownOpen && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-[#121620] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 max-h-52 overflow-y-auto">
                  {targetTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        onSelectTargetTab(tab.id);
                        setDropdownOpen(false);
                      }}
                      className={`w-full text-left p-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                        tab.id === selectedTabId
                          ? 'bg-white/10 text-white font-medium'
                          : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <div className="truncate mr-2">
                        <div className="truncate font-medium text-[11px]">{tab.title}</div>
                        <div className="mono-data text-[10px] opacity-70 truncate">{tab.url}</div>
                      </div>
                      {tab.isLocked && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                          LOCKED
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Capabilities (Core Loop) */}
          <div>
            <div className="text-[11px] font-semibold text-ivory-muted/70 mb-2">
              Agent Pipeline
            </div>

            <div className="pipeline-stepper">
              {capabilities.map((cap, index) => {
                const Icon = cap.icon;
                const isCurrent = currentStage === cap.id;
                const isCompleted = activeStageIndex >= 0 && index < activeStageIndex;
                const stageState = isCompleted
                  ? 'completed'
                  : isCurrent
                    ? 'active'
                    : 'pending';

                return (
                  <div
                    key={cap.id}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`pipeline-step pipeline-step-${stageState}`}
                  >
                    <div
                      className="pipeline-step-icon"
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="text-xs font-medium text-ivory-100">
                        {cap.name}
                      </div>
                      <div className="text-[10px] text-ivory-muted/60 leading-tight">
                        {cap.desc}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
