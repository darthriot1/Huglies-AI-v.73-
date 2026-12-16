import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Loader2,
  PencilLine,
  Database,
  KeyRound,
  Check,
} from 'lucide-react';

export interface FileStreamTrace {
  path: string;
  language: string;
  status: 'writing' | 'done';
  lines: number;
  added: number;
  removed: number;
  startedAt: number;
  durationSec: number;
}

export interface AgentLiveRunState {
  id: string;
  active: boolean;
  stopped?: boolean;
  startedAt: number;
  elapsedSec: number;
  phase: 'thinking' | 'writing' | 'finalizing' | 'done';
  thoughtText: string;
  thoughtDurationSec: number;
  narrationText: string;
  fileTraces: FileStreamTrace[];
  collectionsCount: number;
  secretsCount: number;
  modelName: string;
  modelMaker: string;
  modelRate?: number;
  creditsUsed?: number;
  mode: string;
}

interface AgentLiveTraceProps {
  run: AgentLiveRunState;
  onInspectFile: (filePath: string) => void;
}

function formatClock(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export const AgentLiveTrace: React.FC<AgentLiveTraceProps> = ({ run, onInspectFile }) => {
  const [thoughtOpen, setThoughtOpen] = useState(false);

  const hasThoughts = run.thoughtText.trim().length > 0;
  const showThinkingActive = run.active && run.phase === 'thinking';
  const liveIntervals = Math.max(1, Math.ceil(Math.max(1, run.elapsedSec) / 20));
  const liveCreditsEstimate = liveIntervals * (run.modelRate || 1);

  return (
    <div className="rounded-xl p-4 border border-zinc-800 bg-zinc-950 text-xs space-y-3">
      {/* Header: Working 0:04 or Worked for Xs */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-white font-medium min-w-0">
          {run.active ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-white shrink-0" />
          ) : (
            <Check className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
          )}
          <span className="truncate">
            {run.stopped
              ? 'Stopped'
              : run.active
                ? 'Working'
                : `Worked for ${Math.max(1, run.elapsedSec)}s · ${run.modelName}`}
          </span>
          {run.active ? (
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
              {formatClock(run.elapsedSec)} · ~{liveCreditsEstimate} cr
            </span>
          ) : (
            typeof run.creditsUsed === 'number' && (
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                · {run.creditsUsed} cr
              </span>
            )
          )}
        </div>
        <span className="text-[11px] text-zinc-500 shrink-0">{run.modelMaker}</span>
      </div>

      {/* Clickable file diff chips once complete (matches index.html +56 style) */}
      {!run.active && run.fileTraces.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {run.fileTraces.map((ft) => (
            <button
              key={`chip_${ft.path}`}
              type="button"
              onClick={() => onInspectFile(ft.path)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black border border-zinc-800 hover:border-zinc-500 font-mono text-[11px] text-zinc-200 transition-colors cursor-pointer"
            >
              <span>{ft.path}</span>
              <span className="text-emerald-400">+{ft.added || ft.lines}</span>
            </button>
          ))}
        </div>
      )}

      {/* Expandable Thinking Row */}
      {(showThinkingActive || hasThoughts || run.thoughtDurationSec > 0) && (
        <div>
          <button
            type="button"
            onClick={() => setThoughtOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            {thoughtOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            <span>
              {showThinkingActive
                ? 'Thinking'
                : `Thought for ${Math.max(1, run.thoughtDurationSec)}s`}
            </span>
          </button>

          {showThinkingActive && !thoughtOpen && (
            <p className="mt-1 pl-5 text-[11px] text-zinc-500 line-clamp-2 leading-relaxed">
              {run.thoughtText.trim() || 'Analyzing requirements and architecture...'}
            </p>
          )}

          {thoughtOpen && (
            <div className="mt-2 ml-2 pl-3 border-l border-zinc-800 text-[11px] text-zinc-400 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
              {run.thoughtText.trim() || 'Reasoning through project structure and data bindings.'}
            </div>
          )}
        </div>
      )}

      {/* Live Streamed Narration */}
      {run.narrationText.trim().length > 0 && (
        <div className="text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed">
          {run.narrationText}
        </div>
      )}

      {/* Live File Operations */}
      {run.fileTraces.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {run.fileTraces.map((ft) => (
            <button
              key={ft.path}
              type="button"
              onClick={() => onInspectFile(ft.path)}
              className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-black border border-zinc-900 hover:border-zinc-700 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                {ft.status === 'writing' ? (
                  <PencilLine className="w-3.5 h-3.5 text-white animate-pulse shrink-0" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}
                <span className="text-zinc-400 shrink-0">
                  {ft.status === 'writing' ? 'Writing' : ft.removed > 0 ? 'Rewrote' : 'Created'}
                </span>
                <span className="font-mono text-white truncate">{ft.path}</span>
              </span>

              <span className="font-mono text-[11px] tabular-nums shrink-0 flex items-center gap-2">
                {ft.status === 'writing' ? (
                  <span className="text-zinc-400">{ft.lines} lines</span>
                ) : (
                  <>
                    <span className="text-zinc-200">+{ft.added}</span>
                    {ft.removed > 0 && <span className="text-zinc-500">-{ft.removed}</span>}
                    <span className="text-zinc-500">{ft.durationSec}s</span>
                  </>
                )}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Real Data & Secrets Provisioned Summary */}
      {(run.collectionsCount > 0 || run.secretsCount > 0) && (
        <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-zinc-400">
          {run.collectionsCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3 h-3 text-white" />
              <span>{run.collectionsCount} Real Data collection(s)</span>
            </span>
          )}
          {run.secretsCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3 h-3 text-white" />
              <span>{run.secretsCount} Secret key(s) linked</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
};
