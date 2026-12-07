import React, { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Eye,
  FileText,
  Globe,
  Layers,
  Lock,
  Mic,
  Minus,
  MousePointerClick,
  Plus,
  Scale,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  ActionPermissionLevel,
  AgentSettings,
  DualModelConfigResponse,
  IntegrationProvider,
  PagePerceptionMode,
  ReasoningVisibility,
  VoiceAgentSettings,
} from '@/shared/types';
import { DEFAULT_PROVIDER_MODELS } from '@/shared/constants';
import {
  clampMaxSteps,
  deriveAgentModeFromPermission,
  MAX_MAX_STEPS,
  MIN_MAX_STEPS,
  normalizeDomainInput,
} from '@/shared/agent-settings';
import { isVoiceAgentLanguage } from '@/shared/voice-agent-settings';

interface AgentSettingsTabProps {
  agentSettings: AgentSettings;
  onUpdateAgentSettings: (updater: (prev: AgentSettings) => AgentSettings) => void;
  voiceAgentSettings: VoiceAgentSettings;
  onUpdateVoiceAgentSettings: (updates: Partial<VoiceAgentSettings>) => void;
  providers: IntegrationProvider[];
  backendModels: Record<string, string>;
  dualModelConfig: DualModelConfigResponse | null;
  onSelectActingLlm: (
    providerId: 'gemini' | 'openai' | 'anthropic' | 'ollama',
    modelName?: string
  ) => void;
  onOpenModelConfigModal: () => void;
  onToast: (message: string) => void;
}

interface ToggleSwitchProps {
  id?: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({ id, label, checked, onChange }) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    onClick={onChange}
    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70 ${
      checked ? 'bg-gold' : 'bg-white/20'
    }`}
  >
    <span
      className={`block w-5 h-5 rounded-full transition-transform ${
        checked ? 'translate-x-5 bg-black' : 'translate-x-0 bg-white/75'
      }`}
    />
  </button>
);

const PERMISSION_OPTIONS: Array<{
  id: ActionPermissionLevel;
  title: string;
  badge: string;
  badgeTone: 'safe' | 'recommended' | 'auto';
  description: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'ask_every',
    title: 'Ask Before Every Action',
    badge: 'Safest',
    badgeTone: 'safe',
    description:
      'Agent highlights elements and proposes clicks/typing, waiting for your confirmation.',
    icon: ShieldCheck,
  },
  {
    id: 'smart_approval',
    title: 'Smart Approval',
    badge: 'Recommended',
    badgeTone: 'recommended',
    description:
      'Auto-executes safe read/navigation actions (scrolling, switching tabs, filtering), but pauses before submitting forms, deleting items, or making purchases.',
    icon: Scale,
  },
  {
    id: 'autonomous',
    title: 'Autonomous',
    badge: 'Hands-free',
    badgeTone: 'auto',
    description: 'Executes multi-step tasks end-to-end without interruption.',
    icon: Zap,
  },
];

const REASONING_VISIBILITY_OPTIONS: Array<{
  id: ReasoningVisibility;
  label: string;
  badge?: string;
  description: string;
}> = [
  {
    id: 'collapsed',
    label: 'Collapsed step pill',
    badge: 'Default',
    description: 'Matches your minimal See · Protect · Reason · Act · Verify accordion.',
  },
  {
    id: 'expanded',
    label: 'Expanded live steps',
    description: 'Streams each step open while running.',
  },
  {
    id: 'hidden',
    label: 'Hidden',
    description: 'Shows only the final response.',
  },
];

export const AgentSettingsTab: React.FC<AgentSettingsTabProps> = ({
  agentSettings,
  onUpdateAgentSettings,
  voiceAgentSettings,
  onUpdateVoiceAgentSettings,
  providers,
  backendModels,
  dualModelConfig,
  onSelectActingLlm,
  onOpenModelConfigModal,
  onToast,
}) => {
  const [siteRulesExpanded, setSiteRulesExpanded] = useState(false);
  const [advancedDetailsExpanded, setAdvancedDetailsExpanded] = useState(false);
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);

  const [blockedInput, setBlockedInput] = useState('');
  const [allowedInput, setAllowedInput] = useState('');
  const [domainError, setDomainError] = useState<string | null>(null);

  const handlePermissionSelect = (level: ActionPermissionLevel) => {
    const mode = deriveAgentModeFromPermission(level);
    onUpdateAgentSettings((prev) => ({
      ...prev,
      actionPermissionLevel: level,
      mode,
      confirmBeforeActions: level === 'ask_every',
    }));
    const label =
      PERMISSION_OPTIONS.find((opt) => opt.id === level)?.title || mode;
    onToast(`Action permission set to ${label}`);
  };

  const toggleConfirmation = (
    key: keyof AgentSettings['confirmations']
  ) => {
    onUpdateAgentSettings((prev) => ({
      ...prev,
      confirmations: {
        ...prev.confirmations,
        [key]: !prev.confirmations[key],
      },
    }));
  };

  const handlePerceptionModeChange = (mode: PagePerceptionMode) => {
    onUpdateAgentSettings((prev) => ({
      ...prev,
      perceptionMode: mode,
      takeScreenshotsDuringTask: mode === 'hybrid_vision',
    }));
  };

  const handleMaxStepsChange = (nextSteps: number) => {
    const clamped = clampMaxSteps(nextSteps);
    onUpdateAgentSettings((prev) => ({
      ...prev,
      maxStepsPerTask: clamped,
    }));
  };

  const handleAddDomain = (target: 'blockedDomains' | 'allowedDomains') => {
    const raw = target === 'blockedDomains' ? blockedInput : allowedInput;
    const normalized = normalizeDomainInput(raw);
    if (!normalized) {
      setDomainError('Enter a valid domain such as bank.com or mail.google.com.');
      return;
    }

    setDomainError(null);
    onUpdateAgentSettings((prev) => {
      const nextBlocked = new Set(prev.siteRules.blockedDomains);
      const nextAllowed = new Set(prev.siteRules.allowedDomains);

      if (target === 'blockedDomains') {
        nextAllowed.delete(normalized);
        nextBlocked.add(normalized);
      } else {
        nextBlocked.delete(normalized);
        nextAllowed.add(normalized);
      }

      return {
        ...prev,
        siteRules: {
          blockedDomains: Array.from(nextBlocked),
          allowedDomains: Array.from(nextAllowed),
        },
      };
    });

    if (target === 'blockedDomains') {
      setBlockedInput('');
    } else {
      setAllowedInput('');
    }
  };

  const handleRemoveDomain = (
    target: 'blockedDomains' | 'allowedDomains',
    domain: string
  ) => {
    onUpdateAgentSettings((prev) => ({
      ...prev,
      siteRules: {
        ...prev.siteRules,
        [target]: prev.siteRules[target].filter((item) => item !== domain),
      },
    }));
  };

  const totalSiteRules =
    agentSettings.siteRules.blockedDomains.length +
    agentSettings.siteRules.allowedDomains.length;

  const selectedReasoningOption =
    REASONING_VISIBILITY_OPTIONS.find(
      (opt) => opt.id === agentSettings.reasoningVisibility
    ) || REASONING_VISIBILITY_OPTIONS[0];

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h2 className="text-base font-semibold text-white">Agent</h2>
        <p className="text-xs text-ivory-muted/70 mt-0.5">
          Behavior and automation — control how the agent sees, thinks, and acts on web pages.
        </p>
      </div>

      {/* 1. Autonomy & Action Guardrails */}
      <section
        aria-labelledby="section-autonomy-guardrails"
        className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-gold-light shrink-0" />
              <h3
                id="section-autonomy-guardrails"
                className="text-xs font-semibold text-white"
              >
                Autonomy &amp; Action Guardrails
              </h3>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-gold/15 text-gold-light border border-gold/25 font-medium">
              Safety first
            </span>
          </div>
          <p className="text-[11px] text-ivory-muted/70 leading-relaxed">
            Since VisionAgent can click buttons, type text, and navigate across tabs, set clear
            boundaries on when it must pause and ask first.
          </p>
        </div>

        {/* Action Permission Level (3-Option Selector Cards) */}
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-ivory-200">
            Action Permission Level
          </div>
          <div className="grid grid-cols-1 gap-2.5">
            {PERMISSION_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = agentSettings.actionPermissionLevel === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handlePermissionSelect(option.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-all flex items-start gap-3 ${
                    isSelected
                      ? 'border-gold/60 bg-gold/5 ring-1 ring-gold/20 shadow-[0_0_12px_rgba(212,175,55,0.12)]'
                      : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                  }`}
                >
                  <div
                    className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                      isSelected
                        ? 'bg-gold/15 text-gold-light'
                        : 'bg-white/[0.04] text-ivory-muted'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ivory-100">
                        {option.title}
                      </span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                          option.badgeTone === 'safe'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                            : option.badgeTone === 'recommended'
                              ? 'bg-gold/15 text-gold-light border border-gold/25'
                              : 'bg-white/[0.06] text-ivory-muted border border-white/10'
                        }`}
                      >
                        {option.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-ivory-muted/75 mt-1 leading-relaxed">
                      {option.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* High-Risk Action Confirmations (Toggle List) */}
        <div className="pt-3 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-medium text-ivory-200">
              High-Risk Action Confirmations
            </div>
            {agentSettings.actionPermissionLevel === 'autonomous' && (
              <span className="text-[10px] text-amber-300/80">
                Paused only on blocked sites in Autonomous mode
              </span>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5 min-w-0">
                <Lock className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ivory-100">
                    Confirm before form submissions &amp; logins
                  </p>
                  <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                    Pause before submitting forms, signing in, or entering credentials.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                label="Confirm before form submissions and logins"
                checked={agentSettings.confirmations.formSubmissionsAndLogins}
                onChange={() => toggleConfirmation('formSubmissionsAndLogins')}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5 min-w-0">
                <CreditCard className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ivory-100">
                    Confirm before financial or checkout actions
                  </p>
                  <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                    Always ask before purchases, payments, or money transfers.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                label="Confirm before financial or checkout actions"
                checked={agentSettings.confirmations.financialAndCheckout}
                onChange={() => toggleConfirmation('financialAndCheckout')}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5 min-w-0">
                <Globe className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ivory-100">
                    Confirm before cross-domain navigation
                  </p>
                  <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                    Ask before following links or actions that leave the current website.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                label="Confirm before cross-domain navigation"
                checked={agentSettings.confirmations.crossDomainNavigation}
                onChange={() => toggleConfirmation('crossDomainNavigation')}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. Vision & Page Grounding (SEE) */}
      <section
        aria-labelledby="section-vision-grounding"
        className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-gold-light shrink-0" />
              <h3
                id="section-vision-grounding"
                className="text-xs font-semibold text-white"
              >
                Vision &amp; Page Grounding
              </h3>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] text-ivory-muted border border-white/10 font-mono">
              SEE
            </span>
          </div>
          <p className="text-[11px] text-ivory-muted/70">
            Controls how VisionAgent perceives the active browser tab.
          </p>
        </div>

        {/* Page Perception Mode (Segmented Pill) */}
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-ivory-200">
            Page Perception Mode
          </div>
          <div
            role="radiogroup"
            aria-label="Page Perception Mode"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-[#0b0d14] border border-white/[0.08]"
          >
            <button
              type="button"
              role="radio"
              aria-checked={agentSettings.perceptionMode === 'dom_only'}
              onClick={() => handlePerceptionModeChange('dom_only')}
              className={`text-left p-2.5 rounded-lg transition-all ${
                agentSettings.perceptionMode === 'dom_only'
                  ? 'bg-[#1a1f2e] text-white border border-gold/40 shadow-sm'
                  : 'text-ivory-muted hover:text-ivory-100 border border-transparent'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-gold-light shrink-0" />
                  DOM + Accessibility Tree
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 shrink-0">
                  Fastest
                </span>
              </div>
              <p className="text-[11px] text-ivory-muted/75 mt-1 leading-relaxed">
                Lightweight, text-first parsing ideal for articles, GitHub, and documentation.
              </p>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={agentSettings.perceptionMode === 'hybrid_vision'}
              onClick={() => handlePerceptionModeChange('hybrid_vision')}
              className={`text-left p-2.5 rounded-lg transition-all ${
                agentSettings.perceptionMode === 'hybrid_vision'
                  ? 'bg-[#1a1f2e] text-white border border-gold/40 shadow-sm'
                  : 'text-ivory-muted hover:text-ivory-100 border border-transparent'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-gold-light shrink-0" />
                  Hybrid Vision + DOM
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-gold/15 text-gold-light shrink-0">
                  Balanced
                </span>
              </div>
              <p className="text-[11px] text-ivory-muted/75 mt-1 leading-relaxed">
                Combines DOM structure with viewport screenshots for visual layouts, charts, and
                complex web apps.
              </p>
            </button>
          </div>
        </div>

        {/* Visual Highlighting Overlay */}
        <div className="pt-2 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5 min-w-0">
              <MousePointerClick className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-ivory-100">
                  Visual Highlighting Overlay
                </p>
                <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                  Show bounding boxes &amp; action cursor on the page while acting.
                </p>
              </div>
            </div>
            <ToggleSwitch
              label="Visual Highlighting Overlay"
              checked={agentSettings.visualHighlightOverlay}
              onChange={() =>
                onUpdateAgentSettings((prev) => ({
                  ...prev,
                  visualHighlightOverlay: !prev.visualHighlightOverlay,
                }))
              }
            />
          </div>

          {/* Scroll & Multi-Page Reading */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5 min-w-0">
              <ScrollText className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-ivory-100">
                  Scroll &amp; Multi-Page Reading
                </p>
                <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                  Allow agent to auto-scroll below the fold to capture full-page context instead of
                  just the visible viewport.
                </p>
              </div>
            </div>
            <ToggleSwitch
              label="Scroll and Multi-Page Reading"
              checked={agentSettings.autoScrollBelowFold}
              onChange={() =>
                onUpdateAgentSettings((prev) => ({
                  ...prev,
                  autoScrollBelowFold: !prev.autoScrollBelowFold,
                }))
              }
            />
          </div>
        </div>
      </section>

      {/* 3. Execution & Reasoning Behavior (REASON & ACT) */}
      <section
        aria-labelledby="section-execution-reasoning"
        className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-gold-light shrink-0" />
              <h3
                id="section-execution-reasoning"
                className="text-xs font-semibold text-white"
              >
                Execution &amp; Reasoning Behavior
              </h3>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] text-ivory-muted border border-white/10 font-mono">
              REASON &amp; ACT
            </span>
          </div>
          <p className="text-[11px] text-ivory-muted/70">
            Controls speed, step limits, and how steps appear in Chat and Voice Live.
          </p>
        </div>

        {/* Max Steps per Task (Compact Slider & Stepper) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="max-steps-slider"
              className="text-xs font-medium text-ivory-100"
            >
              Max Steps per Task
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease max steps"
                disabled={agentSettings.maxStepsPerTask <= MIN_MAX_STEPS}
                onClick={() => handleMaxStepsChange(agentSettings.maxStepsPerTask - 1)}
                className="w-6 h-6 rounded-lg bg-[#181c28] border border-white/10 hover:border-white/25 flex items-center justify-center text-ivory-200 disabled:opacity-40"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="min-w-[64px] text-center text-xs font-mono font-semibold text-gold-light bg-gold/10 border border-gold/25 rounded-lg px-2 py-0.5">
                {agentSettings.maxStepsPerTask} steps
              </span>
              <button
                type="button"
                aria-label="Increase max steps"
                disabled={agentSettings.maxStepsPerTask >= MAX_MAX_STEPS}
                onClick={() => handleMaxStepsChange(agentSettings.maxStepsPerTask + 1)}
                className="w-6 h-6 rounded-lg bg-[#181c28] border border-white/10 hover:border-white/25 flex items-center justify-center text-ivory-200 disabled:opacity-40"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
          <input
            id="max-steps-slider"
            type="range"
            min={MIN_MAX_STEPS}
            max={MAX_MAX_STEPS}
            step={1}
            value={agentSettings.maxStepsPerTask}
            onChange={(e) => handleMaxStepsChange(Number(e.target.value))}
            className="w-full accent-gold h-1.5 bg-white/10 rounded-lg cursor-pointer"
          />
          <div className="flex items-center justify-between text-[10px] text-ivory-muted/65">
            <span>{MIN_MAX_STEPS} steps</span>
            <span>Prevents infinite loops on complex pages.</span>
            <span>{MAX_MAX_STEPS} steps</span>
          </div>
        </div>

        {/* Reasoning Visibility in Chat (Pill Selector) */}
        <div className="pt-3 border-t border-white/[0.06] space-y-2">
          <div className="text-xs font-medium text-ivory-100">
            Reasoning Visibility in Chat
          </div>
          <div
            role="radiogroup"
            aria-label="Reasoning Visibility in Chat"
            className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0b0d14] border border-white/[0.08]"
          >
            {REASONING_VISIBILITY_OPTIONS.map((opt) => {
              const isSelected = agentSettings.reasoningVisibility === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() =>
                    onUpdateAgentSettings((prev) => ({
                      ...prev,
                      reasoningVisibility: opt.id,
                    }))
                  }
                  className={`px-2 py-2 rounded-lg text-center transition-all text-[11px] font-medium ${
                    isSelected
                      ? 'bg-[#1a1f2e] text-white border border-gold/40 shadow-sm'
                      : 'text-ivory-muted hover:text-ivory-100 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-ivory-muted/70">
            {selectedReasoningOption.description}
          </p>
        </div>

        {/* Voice Live Interruptions */}
        <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5 min-w-0">
            <Mic className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-ivory-100">
                Voice Live Interruptions
              </p>
              <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                Pause agent actions immediately when I speak.
              </p>
            </div>
          </div>
          <ToggleSwitch
            label="Voice Live Interruptions"
            checked={agentSettings.voiceLiveInterruptions}
            onChange={() =>
              onUpdateAgentSettings((prev) => ({
                ...prev,
                voiceLiveInterruptions: !prev.voiceLiveInterruptions,
              }))
            }
          />
        </div>
      </section>

      {/* 4. Site-Specific Rules (Compact Collapsible Card) */}
      <section
        aria-labelledby="section-site-rules"
        className="rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={siteRulesExpanded}
          onClick={() => setSiteRulesExpanded((open) => !open)}
          className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Globe className="w-4 h-4 text-gold-light mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 id="section-site-rules" className="text-xs font-semibold text-white">
                  Site-Specific Rules
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.06] text-ivory-muted">
                  {totalSiteRules === 0
                    ? 'No custom rules'
                    : `${agentSettings.siteRules.blockedDomains.length} blocked · ${agentSettings.siteRules.allowedDomains.length} trusted`}
                </span>
              </div>
              <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                Choose websites where the agent should never auto-act or always trust.
              </p>
            </div>
          </div>
          {siteRulesExpanded ? (
            <ChevronDown className="w-4 h-4 text-ivory-muted shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-ivory-muted shrink-0" />
          )}
        </button>

        {siteRulesExpanded && (
          <div className="px-4 pb-4 pt-1 border-t border-white/[0.06] space-y-4">
            {domainError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{domainError}</span>
              </div>
            )}

            {/* Blocked Domains */}
            <div className="space-y-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-ivory-100">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                  <span>Never auto-act (Blocked domains)</span>
                </div>
                <p className="text-[11px] text-ivory-muted/65 mt-0.5">
                  Always pause and ask before taking any action on these sites.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="Add blocked domain"
                  placeholder="e.g. bank.com, mail.google.com"
                  value={blockedInput}
                  onChange={(e) => {
                    setBlockedInput(e.target.value);
                    if (domainError) setDomainError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddDomain('blockedDomains');
                    }
                  }}
                  className="flex-1 min-w-0 bg-[#161a26] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 placeholder:text-ivory-muted/50 focus:border-gold/40 outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAddDomain('blockedDomains')}
                  className="px-3 py-1.5 rounded-xl bg-[#181c28] border border-white/10 hover:border-white/25 text-xs font-medium text-ivory-100 shrink-0"
                >
                  Block
                </button>
              </div>
              {agentSettings.siteRules.blockedDomains.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {agentSettings.siteRules.blockedDomains.map((domain) => (
                    <span
                      key={domain}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-200"
                    >
                      <span>{domain}</span>
                      <button
                        type="button"
                        aria-label={`Remove blocked domain ${domain}`}
                        onClick={() => handleRemoveDomain('blockedDomains', domain)}
                        className="hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Allowed Domains */}
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-ivory-100">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Always trust (Allowed domains)</span>
                </div>
                <p className="text-[11px] text-ivory-muted/65 mt-0.5">
                  Trusted domains where routine navigation and reading run smoothly.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="Add trusted domain"
                  placeholder="e.g. github.com"
                  value={allowedInput}
                  onChange={(e) => {
                    setAllowedInput(e.target.value);
                    if (domainError) setDomainError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddDomain('allowedDomains');
                    }
                  }}
                  className="flex-1 min-w-0 bg-[#161a26] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 placeholder:text-ivory-muted/50 focus:border-gold/40 outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAddDomain('allowedDomains')}
                  className="px-3 py-1.5 rounded-xl bg-[#181c28] border border-white/10 hover:border-white/25 text-xs font-medium text-ivory-100 shrink-0"
                >
                  Trust
                </button>
              </div>
              {agentSettings.siteRules.allowedDomains.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {agentSettings.siteRules.allowedDomains.map((domain) => (
                    <span
                      key={domain}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-200"
                    >
                      <span>{domain}</span>
                      <button
                        type="button"
                        aria-label={`Remove trusted domain ${domain}`}
                        onClick={() => handleRemoveDomain('allowedDomains', domain)}
                        className="hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Expandable Technical & Voice Setup (kept collapsed so jargon stays hidden by default) */}
      <section
        aria-labelledby="section-engine-voice-details"
        className="rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={advancedDetailsExpanded}
          onClick={() => setAdvancedDetailsExpanded((open) => !open)}
          className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Sliders className="w-4 h-4 text-ivory-muted mt-0.5 shrink-0" />
            <div className="min-w-0">
              <h3
                id="section-engine-voice-details"
                className="text-xs font-semibold text-white"
              >
                Voice Mode &amp; Engine Details
              </h3>
              <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                Expand to adjust voice replies, speech language, or the underlying AI model.
              </p>
            </div>
          </div>
          {advancedDetailsExpanded ? (
            <ChevronDown className="w-4 h-4 text-ivory-muted shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-ivory-muted shrink-0" />
          )}
        </button>

        {advancedDetailsExpanded && (
          <div className="px-4 pb-4 pt-3 border-t border-white/[0.06] space-y-5">
            {/* Voice Agent preferences */}
            <div className="space-y-3.5">
              <div className="flex items-center gap-2">
                <Mic className="w-3.5 h-3.5 text-ivory-muted" />
                <span className="text-xs font-semibold text-white">Voice Mode</span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ivory-100">Enable voice agent</p>
                  <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                    Allow microphone voice input in Voice Mode.
                  </p>
                </div>
                <ToggleSwitch
                  label="Enable voice agent"
                  checked={voiceAgentSettings.enabled}
                  onChange={() =>
                    onUpdateVoiceAgentSettings({ enabled: !voiceAgentSettings.enabled })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 flex items-start gap-2">
                  <Volume2 className="w-3.5 h-3.5 text-ivory-muted mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-ivory-100">Speak agent replies</p>
                    <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                      Read responses aloud while voice mode is active.
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  label="Speak agent replies"
                  checked={voiceAgentSettings.speakReplies}
                  onChange={() =>
                    onUpdateVoiceAgentSettings({
                      speakReplies: !voiceAgentSettings.speakReplies,
                    })
                  }
                />
              </div>

              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div>
                  <label
                    htmlFor="voice-agent-language"
                    className="text-xs font-medium text-ivory-100"
                  >
                    Speech language
                  </label>
                  <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                    Browser language availability may vary.
                  </p>
                </div>
                <select
                  id="voice-agent-language"
                  value={voiceAgentSettings.language}
                  onChange={(event) => {
                    const language = event.target.value;
                    if (isVoiceAgentLanguage(language)) {
                      onUpdateVoiceAgentSettings({ language });
                    }
                  }}
                  className="min-h-9 w-full sm:w-auto bg-[#181c28] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
                >
                  <option value="device">Device language</option>
                  <option value="en-US">English (United States)</option>
                  <option value="en-GB">English (United Kingdom)</option>
                  <option value="es-ES">Spanish</option>
                  <option value="fr-FR">French</option>
                  <option value="de-DE">German</option>
                  <option value="hi-IN">Hindi</option>
                </select>
              </div>
            </div>

            {/* AI Model selection */}
            <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-gold-light" />
                  <span className="text-xs font-semibold text-white">LLM / VLM Model</span>
                </div>
                <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                  Model used for reasoning and planning tasks.
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative min-w-0 w-full flex-1">
                  <button
                    type="button"
                    onClick={() => setIsModelDropdownOpen(!isModelDropdownOpen)}
                    className="w-full flex items-center justify-between bg-[#161a26] border border-white/10 rounded-xl px-3 py-2 text-xs text-ivory-100 hover:border-white/20 transition-all"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Sparkles className="w-3.5 h-3.5 text-gold-light shrink-0" />
                      <span className="truncate">{agentSettings.model}</span>
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                  </button>

                  {isModelDropdownOpen && (
                    <div className="mt-1 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl space-y-0.5 text-xs">
                      {(
                        [
                          {
                            id: 'gemini' as const,
                            label: `${backendModels.gemini || DEFAULT_PROVIDER_MODELS.gemini} (Google Gemini)`,
                            model: backendModels.gemini || DEFAULT_PROVIDER_MODELS.gemini,
                          },
                          {
                            id: 'openai' as const,
                            label: `${backendModels.openai || DEFAULT_PROVIDER_MODELS.openai} (OpenAI)`,
                            model: backendModels.openai || DEFAULT_PROVIDER_MODELS.openai,
                          },
                          {
                            id: 'anthropic' as const,
                            label: `${backendModels.anthropic || DEFAULT_PROVIDER_MODELS.anthropic} (Anthropic)`,
                            model: backendModels.anthropic || DEFAULT_PROVIDER_MODELS.anthropic,
                          },
                          {
                            id: 'ollama' as const,
                            label: `${backendModels.ollama || DEFAULT_PROVIDER_MODELS.ollama} (Local Ollama)`,
                            model: backendModels.ollama || DEFAULT_PROVIDER_MODELS.ollama,
                          },
                        ]
                      ).map((opt) => {
                        const provState = providers.find((p) => p.id === opt.id);
                        const isConnected = Boolean(provState?.isConnected);
                        const isSelected =
                          agentSettings.model === opt.label ||
                          (dualModelConfig?.preferences.cloud_provider === opt.id &&
                            dualModelConfig?.preferences.operating_mode !== 'local_only') ||
                          (opt.id === 'ollama' &&
                            (dualModelConfig?.preferences.operating_mode === 'local_only' ||
                              dualModelConfig?.preferences.cloud_provider === 'none'));
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setIsModelDropdownOpen(false);
                              onSelectActingLlm(opt.id, opt.model);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-white/10 text-white font-medium'
                                : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                                  isConnected
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-white/5 text-ivory-muted/60'
                                }`}
                              >
                                {isConnected ? 'Connected' : 'Offline'}
                              </span>
                              {isSelected && <Check className="w-3.5 h-3.5 text-gold-light" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onOpenModelConfigModal}
                  className="w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-[#181c28] border border-white/10 hover:border-white/20 text-xs text-ivory-100 flex items-center gap-1.5 transition-all hover:bg-[#1f2434] shrink-0 font-medium"
                >
                  <span>Configure</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
