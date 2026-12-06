import React from 'react';

interface AgentPreviewOrbProps {
  mode?: string;
  size?: number;
  className?: string;
}

const stages = ['See', 'Protect', 'Reason', 'Act', 'Verify'];

export const AgentPreviewOrb: React.FC<AgentPreviewOrbProps> = ({
  mode = 'Balanced',
  size = 140,
  className = '',
}) => (
  <div
    role="img"
    aria-label={`${mode} mode: ${stages.join(', ')}`}
    className={`flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-4 text-center ${className}`}
    style={{ width: size, minHeight: size }}
  >
    <div className="flex w-full items-center justify-between" aria-hidden="true">
      {stages.map((stage, index) => (
        <React.Fragment key={stage}>
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-raised)] text-[11px] font-medium text-[var(--text-secondary)]">
            {index + 1}
          </span>
          {index < stages.length - 1 && (
            <span className="h-px flex-1 bg-[var(--border-subtle)]" />
          )}
        </React.Fragment>
      ))}
    </div>
    <div>
      <p className="text-sm font-semibold text-[var(--text-primary)]">{mode} mode</p>
      <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
        See · protect · reason · act · verify
      </p>
    </div>
  </div>
);
