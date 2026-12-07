import { AgentPipelineStage } from './types';
import { STORAGE_KEYS } from './constants';

export interface PipelineTimingLog {
  stage: AgentPipelineStage;
  completedAt: string;
  durationMs: number;
}

const MAX_PIPELINE_LOGS = 500;
const VALID_STAGES: ReadonlySet<AgentPipelineStage> = new Set([
  'SEE',
  'PROTECT',
  'REASON',
  'ACT',
  'VERIFY',
]);

export function readPipelineTimingLogs(): PipelineTimingLog[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEYS.PIPELINE_TIMING_LOGS);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (entry): entry is PipelineTimingLog =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        VALID_STAGES.has((entry as PipelineTimingLog).stage) &&
        typeof (entry as PipelineTimingLog).completedAt === 'string' &&
        typeof (entry as PipelineTimingLog).durationMs === 'number' &&
        Number.isFinite((entry as PipelineTimingLog).durationMs)
    );
  } catch {
    return [];
  }
}

export function recordPipelineTiming(
  stage: AgentPipelineStage,
  durationMs: number
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const advancedSettings = localStorage.getItem('visionagent_advanced_settings');
    if (!advancedSettings || JSON.parse(advancedSettings)?.enableDebugLogs !== true) return;
    const entries = readPipelineTimingLogs();
    entries.push({
      stage,
      completedAt: new Date().toISOString(),
      durationMs: Math.max(0, Math.round(durationMs)),
    });
    localStorage.setItem(
      STORAGE_KEYS.PIPELINE_TIMING_LOGS,
      JSON.stringify(entries.slice(-MAX_PIPELINE_LOGS))
    );
  } catch (error) {
    console.error('Could not record local pipeline timing.', error);
  }
}
