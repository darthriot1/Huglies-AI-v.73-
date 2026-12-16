import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { HUGLIES_MODELS, ModelId } from '../types/huglies';

interface ModelSelectorProps {
  value: ModelId;
  onChange: (modelId: ModelId) => void;
  compact?: boolean;
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({ value, onChange, compact = false }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = HUGLIES_MODELS.find((m) => m.id === value) || HUGLIES_MODELS[2];
  const hipeModels = HUGLIES_MODELS.filter((m) => m.group === 'Hipe');
  const hugliesModels = HUGLIES_MODELS.filter((m) => m.group === 'Huglies Technologies');

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex items-center justify-between gap-2.5 border border-zinc-800 bg-zinc-950 hover:border-zinc-600 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-sm'
        }`}
        aria-expanded={open}
        aria-label="Select AI Model"
      >
        <span className="font-medium">{selected.name}</span>
        <span className="text-zinc-500 text-xs">by {selected.maker}</span>
        <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
          {selected.creditsPer20s}cr/20s
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className="absolute left-0 mt-2 w-80 bg-black border border-zinc-800 rounded-xl shadow-2xl z-50 overflow-hidden"
          role="listbox"
        >
          <div className="px-3.5 py-2 border-b border-zinc-900 bg-zinc-950 flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Hipe</span>
            <span className="text-[11px] text-zinc-500">External Partner Model</span>
          </div>
          <div className="p-1.5">
            {hipeModels.map((model) => {
              const active = model.id === value;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    onChange(model.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start justify-between gap-2 ${
                    active ? 'bg-zinc-900 text-white' : 'text-zinc-300 hover:bg-zinc-950 hover:text-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium flex-wrap">
                      <span>{model.name}</span>
                      <span className="text-xs text-zinc-500">· {model.maker}</span>
                      <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                        {model.creditsPer20s} cr/20s
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5 leading-snug">{model.summary}</p>
                  </div>
                  {active && <Check className="w-4 h-4 text-white shrink-0 mt-0.5" />}
                </button>
              );
            })}
          </div>

          <div className="px-3.5 py-2 border-y border-zinc-900 bg-zinc-950 flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Huglies Technologies</span>
            <span className="text-[11px] text-zinc-500">In-House Lineup</span>
          </div>
          <div className="p-1.5">
            {hugliesModels.map((model) => {
              const active = model.id === value;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    onChange(model.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start justify-between gap-2 ${
                    active ? 'bg-zinc-900 text-white' : 'text-zinc-300 hover:bg-zinc-950 hover:text-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium flex-wrap">
                      <span>{model.name}</span>
                      <span className="text-xs text-zinc-500">· {model.maker}</span>
                      <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                        {model.creditsPer20s} cr/20s
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5 leading-snug">{model.summary}</p>
                  </div>
                  {active && <Check className="w-4 h-4 text-white shrink-0 mt-0.5" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
