import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Lock,
  Database,
  Cloud,
  Layers,
  Terminal,
  Upload,
  X,
  Image as ImageIcon,
  Film,
  Archive,
  FileText,
} from 'lucide-react';
import { HUGLIES_MODELS, ModelId, MODE_DESCRIPTIONS, WorkspaceMode } from '../types/huglies';
import { ModelSelector } from './ModelSelector';
import { formatFileSize } from '../lib/uploadService';

interface LandingPageProps {
  selectedModel: ModelId;
  onSelectModel: (modelId: ModelId) => void;
  isAuthenticated: boolean;
  pendingFiles?: File[];
  onPendingFilesChange?: (files: File[]) => void;
  onLaunchSignUp: (initialPrompt?: string) => void;
  onEnterWorkspace: (initialPrompt?: string) => void;
}

const LANDING_ACCEPT_ATTR =
  'image/*,video/*,.zip,application/zip,.pdf,.txt,.md,.json,.csv,.html,.htm,.css,.js,.mjs,.jsx,.ts,.tsx,.svg,.xml,.yaml,.yml,.sql,.py';

function classifyPickedFile(file: File): 'image' | 'video' | 'zip' | 'file' {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) {
    return 'video';
  }
  if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    return 'zip';
  }
  return 'file';
}

const QueuedLandingFileChip: React.FC<{ file: File; onRemove: () => void }> = ({
  file,
  onRemove,
}) => {
  const kind = classifyPickedFile(file);
  const [thumbUrl, setThumbUrl] = useState<string>('');

  useEffect(() => {
    if (kind !== 'image') return;
    const url = URL.createObjectURL(file);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, kind]);

  return (
    <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-800 bg-black text-xs text-zinc-200 max-w-[220px]">
      {kind === 'image' && thumbUrl ? (
        <img src={thumbUrl} alt={file.name} className="w-4 h-4 rounded object-cover shrink-0" />
      ) : kind === 'image' ? (
        <ImageIcon className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
      ) : kind === 'video' ? (
        <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
      ) : kind === 'zip' ? (
        <Archive className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
      ) : (
        <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
      )}
      <span className="truncate">{file.name}</span>
      <span className="font-mono text-[10px] text-zinc-500 shrink-0">
        {formatFileSize(file.size)}
      </span>
      <button
        type="button"
        onClick={onRemove}
        title="Remove file"
        className="text-zinc-500 hover:text-white cursor-pointer shrink-0"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};

const STARTER_PROMPTS = [
  'Build a SaaS Stripe checkout & customer waitlist dashboard with real data',
  'Create an executive task planner with persistent records and priority filters',
  'Build an API webhook tester and client directory backed by real collections',
];

export const LandingPage: React.FC<LandingPageProps> = ({
  selectedModel,
  onSelectModel,
  isAuthenticated,
  pendingFiles,
  onPendingFilesChange,
  onLaunchSignUp,
  onEnterWorkspace,
}) => {
  const [promptDraft, setPromptDraft] = useState('');
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [composerDragging, setComposerDragging] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [studioImgFailed, setStudioImgFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const queuedFiles = pendingFiles ?? localFiles;
  const updateQueuedFiles = (next: File[]) => {
    if (onPendingFilesChange) onPendingFilesChange(next);
    else setLocalFiles(next);
  };

  const addFiles = (picked: FileList | File[]) => {
    const arr = Array.from(picked);
    if (arr.length === 0) return;
    const merged = [...queuedFiles];
    for (const f of arr) {
      if (merged.length >= 8) break;
      if (!merged.some((m) => m.name === f.name && m.size === f.size)) {
        merged.push(f);
      }
    }
    updateQueuedFiles(merged);
  };

  const handlePrimaryPromptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned =
      promptDraft.trim() ||
      (queuedFiles.length > 0
        ? 'Analyze and build an application using my attached uploads.'
        : '');
    if (isAuthenticated) {
      onEnterWorkspace(cleaned || undefined);
    } else {
      onLaunchSignUp(cleaned || undefined);
    }
  };

  const modesOrder: WorkspaceMode[] = ['build', 'task', 'chat', 'ask', 'plan'];

  return (
    <div className="min-h-screen bg-black text-white flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 bg-black/90 backdrop-blur-md border-b border-zinc-900">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Huglies AI Code v.73
          </a>

          {/* Zone 2: 4 concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-7 text-sm text-zinc-400">
            <a
              href="#models"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Models
            </a>
            <a
              href="#workspace"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Modes
            </a>
            <a
              href="#data-secrets"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Data &amp; Secrets
            </a>
            <a
              href="#backup"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Cloud Backup
            </a>
          </nav>

          {/* Zone 3: 1 primary CTA button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => (isAuthenticated ? onEnterWorkspace() : onLaunchSignUp())}
              className="px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAuthenticated ? 'Open Workspace' : 'Sign Up Free'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-6 pt-14 pb-20 lg:pt-20 lg:pb-24 border-b border-zinc-900">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between">
              <div>
                <p className="text-xs text-zinc-400 mb-4 tracking-wide">
                  By Huglies Technologies · AI Application Studio
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-white leading-[1.06] mb-6"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.75rem)', textWrap: 'balance' }}
                >
                  Build full-stack software with real data and encrypted secrets.
                </h1>
                <p className="text-base text-zinc-400 leading-relaxed max-w-2xl mb-8">
                  Huglies AI Code v.73 turns natural language into live web applications backed by
                  real cloud collections, Stripe and API key storage, multi-mode engineering workflows,
                  and encrypted account backups.
                </p>
              </div>

              {/* Interactive Prompt Composer */}
              <form
                onSubmit={handlePrimaryPromptSubmit}
                onDragOver={(e) => {
                  e.preventDefault();
                  setComposerDragging(true);
                }}
                onDragLeave={() => setComposerDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setComposerDragging(false);
                  if (e.dataTransfer.files?.length) {
                    addFiles(e.dataTransfer.files);
                  }
                }}
                className={`border rounded-xl p-4 transition-colors ${
                  composerDragging
                    ? 'border-white bg-zinc-900/70'
                    : 'border-zinc-800 bg-zinc-950'
                }`}
              >
                {queuedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-3 pb-3 border-b border-zinc-900">
                    {queuedFiles.map((file, idx) => (
                      <QueuedLandingFileChip
                        key={`${file.name}_${file.size}_${idx}`}
                        file={file}
                        onRemove={() =>
                          updateQueuedFiles(queuedFiles.filter((_, i) => i !== idx))
                        }
                      />
                    ))}
                  </div>
                )}

                <textarea
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  rows={3}
                  placeholder="Describe the app you want Huglies AI Code to build, or drop files, pics, ZIPs, or videos..."
                  className="w-full bg-transparent text-sm text-white placeholder-zinc-500 resize-none focus:outline-none mb-4 leading-relaxed"
                />
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-900">
                  <div className="flex flex-wrap items-center gap-2">
                    <ModelSelector value={selectedModel} onChange={onSelectModel} compact />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-zinc-300 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={LANDING_ACCEPT_ATTR}
                      onChange={(e) => {
                        if (e.target.files) addFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{isAuthenticated ? 'Build in Workspace' : 'Start Building'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>

              <div className="mt-5 flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setPromptDraft(sample)}
                    className="text-left text-xs text-zinc-400 hover:text-white border border-zinc-900 hover:border-zinc-700 bg-black px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 flex">
              <div className="relative w-full min-h-[320px] lg:h-full rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_obsidian_architecture_1797190056399.jpg"
                    alt="Obsidian monochrome architectural monolith representing Huglies AI Code v.73"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-b from-zinc-900 to-black text-center">
                    <Terminal className="w-10 h-10 text-white mb-4" />
                    <p className="text-sm font-medium text-white">Huglies AI Code v.73</p>
                    <p className="text-xs text-zinc-400 mt-1">Obsidian Engineering Runtime</p>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent flex items-end p-6">
                  <div>
                    <p className="text-xs text-zinc-300">Release v.73 · Monochrome Workspace</p>
                    <p className="text-sm font-semibold text-white mt-1">
                      Live preview, real Firestore collections, and server-proxied API secrets.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column proof strip directly below hero */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mt-14 pt-10 border-t border-zinc-900">
            <div>
              <p className="font-mono text-2xl font-semibold text-white tabular-nums">4 Models</p>
              <p className="text-xs text-zinc-400 mt-1">Hipe + Huglies Technologies lineup</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-white tabular-nums">5 Modes</p>
              <p className="text-xs text-zinc-400 mt-1">Build, Task, Chat, Ask, and Plan</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-white tabular-nums">AES-256</p>
              <p className="text-xs text-zinc-400 mt-1">Encrypted API &amp; Stripe Secrets Vault</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-white tabular-nums">Real Data</p>
              <p className="text-xs text-zinc-400 mt-1">AI-provisioned app collections &amp; cloud backup</p>
            </div>
          </div>
        </section>

        {/* Models Lineup Section */}
        <section id="models" className="max-w-7xl mx-auto px-6 py-20 border-b border-zinc-900">
          <div className="max-w-2xl mb-12">
            <p className="text-xs text-zinc-400 mb-2">Model Lineup</p>
            <h2 className="font-display text-3xl font-bold tracking-tight text-white">
              Choose the right engine, clearly attributed by maker.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Hipe Partner Model */}
            <div className="lg:col-span-4 border border-zinc-800 bg-zinc-950 rounded-xl p-6 flex flex-col justify-between">
              <div>
                <p className="text-xs text-zinc-400 mb-3">Made by Hipe</p>
                {HUGLIES_MODELS.filter((m) => m.group === 'Hipe').map((model) => (
                  <div key={model.id}>
                    <h3 className="text-xl font-semibold text-white">{model.name}</h3>
                    <p className="text-xs text-zinc-500 mt-1">
                      {model.maker} · {model.tier} · {model.creditsPer20s} cr / 20s
                    </p>
                    <p className="text-sm text-zinc-300 mt-4 leading-relaxed">{model.summary}</p>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectModel('jarvis-1.1-flash');
                  if (isAuthenticated) onEnterWorkspace();
                  else onLaunchSignUp();
                }}
                className="mt-8 w-full py-2.5 px-4 text-xs font-semibold border border-zinc-700 hover:border-white text-white rounded-lg transition-colors cursor-pointer"
              >
                Use Jarvis 1.1 Flash
              </button>
            </div>

            {/* Huglies Technologies Lineup */}
            <div className="lg:col-span-8 border border-zinc-800 bg-zinc-950 rounded-xl p-6">
              <p className="text-xs text-zinc-400 mb-5">Made by Huglies Technologies</p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {HUGLIES_MODELS.filter((m) => m.group === 'Huglies Technologies').map((model) => (
                  <div
                    key={model.id}
                    className="flex flex-col justify-between border-t border-zinc-800 pt-4 md:border-t-0 md:border-l md:first:border-l-0 md:pl-6 md:first:pl-0"
                  >
                    <div>
                      <h3 className="text-lg font-semibold text-white">{model.name}</h3>
                      <p className="text-xs text-zinc-500 mt-1">
                        {model.maker} · {model.tier} · {model.creditsPer20s} cr / 20s
                      </p>
                      <p className="text-sm text-zinc-400 mt-3 leading-relaxed">{model.summary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectModel(model.id);
                        if (isAuthenticated) onEnterWorkspace();
                        else onLaunchSignUp();
                      }}
                      className="mt-6 w-full py-2 px-3 text-xs font-medium bg-zinc-900 hover:bg-white hover:text-black text-white rounded-lg transition-colors cursor-pointer"
                    >
                      Select {model.name.replace('Huglies AI ', '')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Five Modes Section */}
        <section id="workspace" className="max-w-7xl mx-auto px-6 py-20 border-b border-zinc-900">
          <div className="max-w-2xl mb-12">
            <p className="text-xs text-zinc-400 mb-2">Workspace Modes</p>
            <h2 className="font-display text-3xl font-bold tracking-tight text-white">
              Five dedicated modes inside one unified project environment.
            </h2>
          </div>

          <div className="divide-y divide-zinc-900 border-y border-zinc-900">
            {modesOrder.map((modeKey, idx) => {
              const info = MODE_DESCRIPTIONS[modeKey];
              return (
                <div
                  key={modeKey}
                  className="py-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-center"
                >
                  <div className="md:col-span-4 flex items-center gap-4">
                    <span className="font-mono text-xs text-zinc-500 tabular-nums">
                      0{idx + 1}.
                    </span>
                    <h3 className="text-lg font-semibold text-white">{info.label}</h3>
                  </div>
                  <p className="md:col-span-6 text-sm text-zinc-400">{info.summary}</p>
                  <div className="md:col-span-2 md:text-right">
                    <span className="text-xs text-zinc-500">
                      {info.writesFiles ? 'Writes Code & Data' : 'Read & Plan Safe'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Real Data, Secrets Storage & Cloud Backup */}
        <section id="data-secrets" className="max-w-7xl mx-auto px-6 py-20 border-b border-zinc-900">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-5">
              <div className="relative h-full min-h-[300px] rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                {!studioImgFailed ? (
                  <img
                    src="/src/assets/images/studio_monochrome_workstation_1797190057909.jpg"
                    alt="Monochrome developer workstation running Huglies AI Code"
                    referrerPolicy="no-referrer"
                    onError={() => setStudioImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center p-8 bg-zinc-950">
                    <Layers className="w-10 h-10 text-white" />
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-between gap-8">
              <div>
                <p className="text-xs text-zinc-400 mb-2">Production Infrastructure</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-white mb-6">
                  Real databases, Stripe &amp; API key storage, and cloud backups out of the box.
                </h2>

                <div className="space-y-6">
                  <div className="flex gap-4">
                    <Database className="w-5 h-5 text-white shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-white">
                        AI-Provisioned Real App Data
                      </h3>
                      <p className="text-sm text-zinc-400 mt-1 leading-relaxed">
                        Built apps are never stuck with fake static arrays. Huglies AI models create
                        live Firestore collections, seed records, and wire CRUD operations through the
                        built-in Huglies App Runtime bridge.
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-4">
                    <Lock className="w-5 h-5 text-white shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-white">
                        Encrypted Secrets Storage
                      </h3>
                      <p className="text-sm text-zinc-400 mt-1 leading-relaxed">
                        Store Stripe keys, OpenAI keys, Resend keys, and custom webhooks encrypted in
                        your account vault. When AI builds a payment or API workflow, it registers the
                        required secret key slot and routes calls through our server proxy.
                      </p>
                    </div>
                  </div>

                  <div id="backup" className="flex gap-4">
                    <Cloud className="w-5 h-5 text-white shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-white">
                        Secure Cloud Backup for Data &amp; Settings
                      </h3>
                      <p className="text-sm text-zinc-400 mt-1 leading-relaxed">
                        Create verifiable cloud snapshots of every project, user preference, real data
                        schema, and vault index so your workspace restores cleanly across sessions.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-6 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm text-zinc-300">
                    Ready to build your first full-stack project?
                  </p>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Includes 20 free credits every day (resets daily) + 15 bonus credits per referred friend.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => (isAuthenticated ? onEnterWorkspace() : onLaunchSignUp())}
                  className="px-5 py-2.5 text-sm font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAuthenticated ? 'Enter Workspace' : 'Create Free Account'}
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-900 bg-black">
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-400">
            <p>Huglies AI Code v.73 · Huglies Technologies</p>
            <p>Black &amp; White Precision Builder · Powered by Hipe &amp; Huglies AI</p>
          </div>
          <div className="pt-4 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
            <p className="text-zinc-300">
              &ldquo;In the beginning was the Word, and the Word was with God, and the Word was God.&rdquo;
            </p>
            <span className="font-mono text-zinc-400 whitespace-nowrap shrink-0">John 1:1</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
