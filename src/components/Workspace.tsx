import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Code2,
  Play,
  ListTodo,
  FileText,
  FolderKanban,
  Database,
  KeyRound,
  Cloud,
  LogOut,
  Send,
  Download,
  Plus,
  Check,
  Trash2,
  Sparkles,
  ArrowUpRight,
  Square,
  RotateCcw,
  GripVertical,
  History,
  Globe,
  Copy,
  X,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Gift,
  Upload,
  Film,
  Archive,
  FileCode2,
} from 'lucide-react';
import JSZip from 'jszip';
import {
  AgentAttachmentPayload,
  AgentResponsePayload,
  AppCollection,
  CloudBackupRecord,
  CreditWallet,
  DAILY_CREDITS_LIMIT,
  HUGLIES_MODELS,
  MODE_DESCRIPTIONS,
  ModelId,
  ProjectFilesMap,
  ProjectMessage,
  ProjectRecord,
  ProjectTask,
  ReferralRecord,
  SecretEntry,
  UploadedAsset,
  UserProfile,
  WorkspaceMode,
  calculateRunCreditCost,
  getModelOption,
} from '../types/huglies';
import {
  addAppRecord,
  addProjectMessage,
  claimQualifiedReferrals,
  createProject,
  createProjectTask,
  deleteProjectTask,
  getMyReferralProgress,
  getOrInitCreditWallet,
  getTodayUtcDay,
  listAppCollections,
  listAppRecords,
  listCloudBackups,
  listProjectMessages,
  listProjectTasks,
  listProjects,
  listSecrets,
  pushFirestoreDataToPublished,
  spendCreditAndAdvanceReferral,
  syncPublishedDataToFirestore,
  updateProjectFilesAndState,
  updateProjectTaskStatus,
  upsertAppCollection,
  upsertSecret,
} from '../lib/firestoreService';
import {
  buildPayloadFromExistingAsset,
  extractZipIntoProject,
  formatFileSize,
  listMyUploads,
  prepareAttachmentFromFile,
} from '../lib/uploadService';
import { auth } from '../lib/firebase';
import { computeChangedLineIndices, renderHighlightedLine } from '../lib/codeSyntax';
import { ModelSelector } from './ModelSelector';
import { assembleHtmlBundle, LivePreview } from './LivePreview';
import { AgentLiveRunState, AgentLiveTrace, FileStreamTrace } from './AgentLiveTrace';
import { CreditsModal } from './CreditsModal';
import { UploadPanel } from './UploadPanel';
import {
  CloudBackupView,
  ProjectsView,
  RealDataView,
  SecretsVaultView,
} from './WorkspaceSubViews';

type WorkspaceSection = 'studio' | 'projects' | 'data' | 'secrets' | 'uploads' | 'backup';
type StudioTab = 'preview' | 'code' | 'tasks' | 'plan';

interface WorkspaceProps {
  uid: string;
  profile: UserProfile;
  initialProjectId?: string;
  initialPrompt?: string;
  initialFiles?: File[];
  initialModel?: ModelId;
  incomingReferralCode?: string;
  onConsumeInitialPrompt: () => void;
  onConsumeInitialFiles?: () => void;
  onSignOut: () => void;
  onBackToLanding: () => void;
  onRefreshProfile: () => Promise<void>;
}

const WORKSPACE_ACCEPT_ATTR =
  'image/*,video/*,.zip,application/zip,.pdf,.txt,.md,.json,.csv,.html,.htm,.css,.js,.mjs,.jsx,.ts,.tsx,.svg,.xml,.yaml,.yml,.sql,.py';

const MODES: WorkspaceMode[] = ['build', 'task', 'chat', 'ask', 'plan'];

interface ProjectCheckpoint {
  id: string;
  label: string;
  createdAt: string;
  fileCount: number;
  files: ProjectFilesMap;
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split('\n').length;
}

function slugifyName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s.length >= 3 ? s : 'huglies-app';
}

export const Workspace: React.FC<WorkspaceProps> = ({
  uid,
  profile,
  initialProjectId,
  initialPrompt,
  initialFiles,
  initialModel,
  incomingReferralCode,
  onConsumeInitialPrompt,
  onConsumeInitialFiles,
  onSignOut,
  onBackToLanding,
  onRefreshProfile,
}) => {
  const [section, setSection] = useState<WorkspaceSection>('studio');
  const [studioTab, setStudioTab] = useState<StudioTab>('preview');

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialProjectId || '');
  const [messages, setMessages] = useState<ProjectMessage[]>([]);
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [collections, setCollections] = useState<AppCollection[]>([]);
  const [secrets, setSecrets] = useState<SecretEntry[]>([]);
  const [backups, setBackups] = useState<CloudBackupRecord[]>([]);

  const [activeMode, setActiveMode] = useState<WorkspaceMode>('build');
  const [selectedModel, setSelectedModel] = useState<ModelId>(
    initialModel || profile.defaultModel || 'huglies-1.6-elite'
  );
  const [promptInput, setPromptInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [agentError, setAgentError] = useState('');

  // Live streaming trace + live streaming code buffer
  const [liveRuns, setLiveRuns] = useState<Record<string, AgentLiveRunState>>({});
  const [messageTraces, setMessageTraces] = useState<Record<string, AgentLiveRunState>>({});
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [streamingFiles, setStreamingFiles] = useState<ProjectFilesMap | null>(null);
  const [activeStreamingFile, setActiveStreamingFile] = useState<string | null>(null);

  // Diff review bar after build completes
  const [pendingDiffReview, setPendingDiffReview] = useState<{
    changedFiles: string[];
    previousFiles: ProjectFilesMap;
  } | null>(null);

  const [selectedFilePath, setSelectedFilePath] = useState<string>('index.html');
  const [codeDraft, setCodeDraft] = useState<string>('');
  const [editingRawCode, setEditingRawCode] = useState<boolean>(false);
  const [agentPaneWidth, setAgentPaneWidth] = useState<number>(440);
  const [isResizingPane, setIsResizingPane] = useState<boolean>(false);
  const [newFileName, setNewFileName] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const [quickSecretKey, setQuickSecretKey] = useState<string | null>(null);
  const [quickSecretVal, setQuickSecretVal] = useState('');

  // Version history checkpoints & Live Publish modal state
  const [checkpoints, setCheckpoints] = useState<ProjectCheckpoint[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishSlug, setPublishSlug] = useState('');
  const [publishTitle, setPublishTitle] = useState('');
  const [publishDesc, setPublishDesc] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Daily Credits (20/day) & Referral Rewards (+15)
  const [creditWallet, setCreditWallet] = useState<CreditWallet | null>(null);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [myReferralProgress, setMyReferralProgress] = useState<ReferralRecord | null>(null);
  const [creditsModalOpen, setCreditsModalOpen] = useState(false);

  // Uploads & multimodal prompt attachments
  const [projectUploads, setProjectUploads] = useState<UploadedAsset[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<AgentAttachmentPayload[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const [composerDragging, setComposerDragging] = useState(false);
  const [extractingZipId, setExtractingZipId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const codeStreamScrollRef = useRef<HTMLDivElement>(null);
  const composerFileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const autoPromptRanRef = useRef(false);
  const initialFilesProcessedRef = useRef(false);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;
  const displayedFiles: ProjectFilesMap = streamingFiles || activeProject?.files || {};

  const refreshCredits = useCallback(async () => {
    const initialized = await getOrInitCreditWallet(
      uid,
      profile.displayName,
      incomingReferralCode
    );
    const { wallet: claimedWallet, referrals: refList } = await claimQualifiedReferrals(
      uid,
      initialized
    );
    setCreditWallet(claimedWallet);
    setReferrals(refList);
    if (claimedWallet.referredByCode) {
      const prog = await getMyReferralProgress(uid);
      setMyReferralProgress(prog);
    } else {
      setMyReferralProgress(null);
    }
    return claimedWallet;
  }, [uid, profile.displayName, incomingReferralCode]);

  const refreshGlobalData = useCallback(async () => {
    const [projList, secList, bkpList] = await Promise.all([
      listProjects(uid),
      listSecrets(uid),
      listCloudBackups(uid),
      refreshCredits(),
    ]);

    let finalProjects = projList;
    if (finalProjects.length === 0) {
      const created = await createProject(uid, {
        name: 'Obsidian Launchpad',
        description: 'Starter full-stack app wired with Real Data persistence.',
        selectedModel: profile.defaultModel,
      });
      finalProjects = [created];
    }

    setProjects(finalProjects);
    setSecrets(secList);
    setBackups(bkpList);

    setActiveProjectId((prev) => {
      if (prev && finalProjects.some((p) => p.id === prev)) return prev;
      if (initialProjectId && finalProjects.some((p) => p.id === initialProjectId)) {
        return initialProjectId;
      }
      return finalProjects[0].id;
    });
  }, [uid, profile.defaultModel, initialProjectId, refreshCredits]);

  const refreshUploads = useCallback(async (projectId: string) => {
    if (!projectId) return;
    const list = await listMyUploads(projectId);
    setProjectUploads(list);
  }, []);

  const refreshProjectDetails = useCallback(
    async (projectId: string) => {
      if (!projectId) return;
      await syncPublishedDataToFirestore(uid, projectId).catch(() => {});
      const [msgs, tks, cols, uploads] = await Promise.all([
        listProjectMessages(uid, projectId),
        listProjectTasks(uid, projectId),
        listAppCollections(uid, projectId),
        listMyUploads(projectId),
      ]);
      setMessages(msgs);
      setTasks(tks);
      setCollections(cols);
      setProjectUploads(uploads);
    },
    [uid]
  );

  useEffect(() => {
    refreshGlobalData();
  }, [refreshGlobalData]);

  useEffect(() => {
    if (!activeProject) return;
    refreshProjectDetails(activeProject.id);
    setActiveMode(activeProject.activeMode || 'build');
    setSelectedModel(initialModel || activeProject.selectedModel || profile.defaultModel);
    const fileKeys = Object.keys(activeProject.files || {});
    const nextFile = fileKeys.includes('index.html') ? 'index.html' : fileKeys[0] || '';
    setSelectedFilePath(nextFile);
    setCodeDraft(activeProject.files?.[nextFile]?.content || '');
    setPendingDiffReview(null);
    setPublishSlug(slugifyName(activeProject.name));
    setPublishTitle(activeProject.name);
    setPublishDesc(activeProject.description || '');
    setPublishedUrl('');
    setPublishError('');
    try {
      const raw = localStorage.getItem(`huglies_versions_${uid}_${activeProject.id}`);
      setCheckpoints(raw ? (JSON.parse(raw) as ProjectCheckpoint[]) : []);
    } catch {
      setCheckpoints([]);
    }
  }, [activeProject?.id]);

  // Automatically sync live published app records when user returns to Studio tab
  useEffect(() => {
    if (!activeProject?.id) return;
    const handleFocus = () => {
      refreshProjectDetails(activeProject.id);
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [activeProject?.id, refreshProjectDetails]);

  const saveCheckpoint = useCallback(
    (label: string, filesMap: ProjectFilesMap) => {
      if (!activeProject) return;
      const entry: ProjectCheckpoint = {
        id: `chk_${Date.now()}`,
        label: label.slice(0, 80),
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        fileCount: Object.keys(filesMap).length,
        files: filesMap,
      };
      setCheckpoints((prev) => {
        const next = [entry, ...prev].slice(0, 15);
        try {
          localStorage.setItem(`huglies_versions_${uid}_${activeProject.id}`, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [activeProject, uid]
  );

  useEffect(() => {
    if (streamingFiles) {
      setCodeDraft(streamingFiles[selectedFilePath]?.content || '');
      return;
    }
    if (!activeProject) return;
    setCodeDraft(activeProject.files?.[selectedFilePath]?.content || '');
  }, [selectedFilePath, activeProject?.files, streamingFiles]);

  // Auto-scroll live streaming code down to the newest lines
  useEffect(() => {
    if (activeStreamingFile && codeStreamScrollRef.current) {
      codeStreamScrollRef.current.scrollTop = codeStreamScrollRef.current.scrollHeight;
    }
  }, [codeDraft, activeStreamingFile]);

  // Auto-scroll messages area while streaming
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeRunId, liveRuns]);

  // Live 1s timer while an agent run is active
  useEffect(() => {
    if (!activeRunId) return;
    const interval = setInterval(() => {
      setLiveRuns((prev) => {
        const cur = prev[activeRunId];
        if (!cur || !cur.active) return prev;
        return {
          ...prev,
          [activeRunId]: {
            ...cur,
            elapsedSec: Math.max(0, Math.floor((Date.now() - cur.startedAt) / 1000)),
          },
        };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [activeRunId]);

  // Resizable split-pane mouse tracking
  useEffect(() => {
    if (!isResizingPane) return;
    const handleMouseMove = (e: MouseEvent) => {
      // Account for left sidebar (240px)
      const nextWidth = Math.min(720, Math.max(320, e.clientX - 240));
      setAgentPaneWidth(nextWidth);
    };
    const handleMouseUp = () => {
      setIsResizingPane(false);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingPane]);

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const handleAttachFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!activeProject) return [];
      const picked = Array.from(fileList).slice(0, 8);
      if (picked.length === 0) return [];
      setAgentError('');
      setUploadingAttachments(true);
      const added: AgentAttachmentPayload[] = [];
      try {
        for (const file of picked) {
          const { payload } = await prepareAttachmentFromFile(file, activeProject.id);
          added.push(payload);
        }
        setPendingAttachments((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          return [...prev, ...added.filter((a) => !existingIds.has(a.id))];
        });
        await refreshUploads(activeProject.id);
      } catch (err) {
        setAgentError(err instanceof Error ? err.message : 'Failed to upload attachment.');
      } finally {
        setUploadingAttachments(false);
      }
      return added;
    },
    [activeProject, refreshUploads]
  );

  const handleExtractAttachedZip = async (att: AgentAttachmentPayload) => {
    if (!activeProject) return;
    setExtractingZipId(att.id);
    setAgentError('');
    try {
      const res = await extractZipIntoProject(att.url, activeProject.id, activeProject.files);
      if (res.addedCodeFiles.length > 0) {
        const nextEntry = res.addedCodeFiles.includes('index.html')
          ? 'index.html'
          : activeProject.entryFile;
        await updateProjectFilesAndState(uid, activeProject.id, {
          files: res.nextFiles,
          entryFile: nextEntry,
        });
        setSelectedFilePath(
          res.addedCodeFiles.includes('index.html') ? 'index.html' : res.addedCodeFiles[0]
        );
        setStudioTab('code');
        await refreshGlobalData();
      }
      await refreshUploads(activeProject.id);
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Failed to extract ZIP archive.');
    } finally {
      setExtractingZipId(null);
    }
  };

  const runAgentTurn = useCallback(
    async (
      overridePrompt?: string,
      overrideMode?: WorkspaceMode,
      overrideAttachments?: AgentAttachmentPayload[]
    ) => {
      if (!activeProject) return;
      const attachmentsToSend = overrideAttachments ?? (overridePrompt ? [] : pendingAttachments);
      const rawPrompt = (overridePrompt ?? promptInput).trim();
      const promptText =
        rawPrompt ||
        (attachmentsToSend.length > 0
          ? 'Analyze and integrate the attached uploads into the project.'
          : '');
      const runMode = overrideMode ?? activeMode;
      if (!promptText || generating) return;

      const modelSpec = getModelOption(selectedModel);

      // Verify & auto-reset daily credits before running AI generation
      const activeWallet = await refreshCredits();
      const totalAvailable = activeWallet.dailyRemaining + activeWallet.bonusCredits;
      if (totalAvailable <= 0) {
        setAgentError(
          `You have 0 credits remaining today. Credits reset to ${DAILY_CREDITS_LIMIT} tomorrow, or refer a friend to earn +15 bonus credits.`
        );
        setCreditsModalOpen(true);
        return;
      }
      if (totalAvailable < modelSpec.creditsPer20s) {
        setAgentError(
          `${modelSpec.name} uses ${modelSpec.creditsPer20s} credits per 20s (you have ${totalAvailable} left). Switch to a lighter model or refer a friend for +15 credits.`
        );
        setCreditsModalOpen(true);
        return;
      }

      const preBuildFiles: ProjectFilesMap = { ...(activeProject.files || {}) };
      setAgentError('');
      setGenerating(true);
      setPendingDiffReview(null);
      if (!overridePrompt) setPromptInput('');
      if (!overrideAttachments && !overridePrompt) setPendingAttachments([]);

      const runId = `run_${Date.now()}`;
      const startedAt = Date.now();
      let thoughtEndedAt: number | null = null;

      let liveTrace: AgentLiveRunState = {
        id: runId,
        active: true,
        startedAt,
        elapsedSec: 0,
        phase: 'thinking',
        thoughtText: '',
        thoughtDurationSec: 0,
        narrationText: '',
        fileTraces: [],
        collectionsCount: 0,
        secretsCount: 0,
        modelName: modelSpec.name,
        modelMaker: modelSpec.maker,
        modelRate: modelSpec.creditsPer20s,
        mode: runMode,
      };
      const streamingFilesMap: ProjectFilesMap = { ...preBuildFiles };

      const syncLiveTrace = () => {
        const snapshot = { ...liveTrace, fileTraces: [...liveTrace.fileTraces] };
        setLiveRuns((prev) => ({
          ...prev,
          [runId]: {
            ...snapshot,
            elapsedSec: prev[runId]?.elapsedSec ?? snapshot.elapsedSec,
          },
        }));
      };

      setActiveRunId(runId);
      syncLiveTrace();

      if (runMode === 'build') {
        setStreamingFiles({ ...streamingFilesMap });
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const savedUserContent =
          attachmentsToSend.length > 0
            ? `${promptText}\n\n[Attached: ${attachmentsToSend.map((a) => a.name).join(', ')}]`
            : promptText;

        await addProjectMessage(uid, activeProject.id, {
          role: 'user',
          mode: runMode,
          modelId: selectedModel,
          modelAuthor: modelSpec.maker,
          content: savedUserContent,
          summary: promptText.slice(0, 140),
        });

        await refreshProjectDetails(activeProject.id);

        const res = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mode: runMode,
            modelId: selectedModel,
            prompt: promptText,
            attachments: attachmentsToSend,
            history: messages.slice(-8).map((m) => ({
              role: m.role,
              mode: m.mode,
              content: m.content,
            })),
            projectName: activeProject.name,
            files: preBuildFiles,
            collections: collections.map((c) => ({
              name: c.name,
              fieldNames: c.fieldNames,
              description: c.description,
            })),
            configuredSecrets: secrets.map((s) => ({
              keyName: s.keyName,
              provider: s.provider,
              hasValue: s.hasValue,
            })),
            tasks: tasks.map((t) => ({
              title: t.title,
              status: t.status,
              priority: t.priority,
            })),
            planMarkdown: activeProject.planMarkdown,
          }),
        });

        if (!res.ok || !res.body) {
          const errText = await res.text().catch(() => '');
          throw new Error(errText || 'Failed to start AI stream.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let finalPayload: AgentResponsePayload | null = null;
        const fileStartTimes: Record<string, number> = {};

        const markThoughtDone = () => {
          if (thoughtEndedAt === null) {
            thoughtEndedAt = Date.now();
            const dur = Math.max(1, Math.round((thoughtEndedAt - startedAt) / 1000));
            liveTrace = { ...liveTrace, phase: 'writing', thoughtDurationSec: dur };
            syncLiveTrace();
          }
        };

        const processRawEvent = (rawEvent: string): AgentResponsePayload | null => {
          const line = rawEvent
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!line) return null;

          let ev: {
            type: string;
            delta?: string;
            path?: string;
            language?: string;
            content?: string;
            error?: string;
            payload?: AgentResponsePayload;
          };
          try {
            ev = JSON.parse(line.slice(6));
          } catch {
            return null;
          }

          if (ev.type === 'error') {
            throw new Error(ev.error || 'Agent stream failed.');
          }

          if (ev.type === 'thought' && ev.delta) {
            liveTrace = { ...liveTrace, thoughtText: liveTrace.thoughtText + ev.delta };
            syncLiveTrace();
          }

          if ((ev.type === 'plan_delta' || ev.type === 'text_delta') && ev.delta) {
            markThoughtDone();
            liveTrace = { ...liveTrace, narrationText: liveTrace.narrationText + ev.delta };
            syncLiveTrace();
          }

          if (ev.type === 'file_start' && ev.path) {
            markThoughtDone();
            const fPath = ev.path;
            const fLang = ev.language || 'text';
            fileStartTimes[fPath] = Date.now();

            setActiveStreamingFile(fPath);
            setSelectedFilePath(fPath);
            setEditingRawCode(false);
            if (runMode === 'build') {
              setSection('studio');
              setStudioTab('code');
            }

            streamingFilesMap[fPath] = { language: fLang, content: '' };
            setStreamingFiles({ ...streamingFilesMap });

            const nextTrace: FileStreamTrace = {
              path: fPath,
              language: fLang,
              status: 'writing',
              lines: 0,
              added: 0,
              removed: 0,
              startedAt: Date.now(),
              durationSec: 0,
            };
            liveTrace = {
              ...liveTrace,
              fileTraces: [...liveTrace.fileTraces.filter((f) => f.path !== fPath), nextTrace],
            };
            syncLiveTrace();
          }

          if (ev.type === 'file_delta' && ev.path && ev.delta) {
            const fPath = ev.path;
            const deltaText = ev.delta;
            const prevContent = streamingFilesMap[fPath]?.content || '';
            const combined = prevContent + deltaText;
            const newLineCount = countLines(combined);

            streamingFilesMap[fPath] = {
              language: streamingFilesMap[fPath]?.language || 'text',
              content: combined,
            };
            setStreamingFiles({ ...streamingFilesMap });

            liveTrace = {
              ...liveTrace,
              fileTraces: liveTrace.fileTraces.map((ft) =>
                ft.path === fPath ? { ...ft, lines: newLineCount } : ft
              ),
            };
            syncLiveTrace();
          }

          if (ev.type === 'file_end' && ev.path) {
            const fPath = ev.path;
            const finalContent = ev.content ?? '';
            const oldLines = countLines(preBuildFiles[fPath]?.content || '');
            const newLines = countLines(finalContent);
            const added = preBuildFiles[fPath] ? Math.max(1, newLines) : newLines;
            const removed = preBuildFiles[fPath] ? Math.min(oldLines, Math.max(0, oldLines - 2)) : 0;
            const dur = Math.max(
              1,
              Math.round((Date.now() - (fileStartTimes[fPath] || Date.now())) / 1000)
            );

            streamingFilesMap[fPath] = {
              language: streamingFilesMap[fPath]?.language || 'text',
              content: finalContent,
            };
            setStreamingFiles({ ...streamingFilesMap });

            liveTrace = {
              ...liveTrace,
              fileTraces: liveTrace.fileTraces.map((ft) =>
                ft.path === fPath
                  ? {
                      ...ft,
                      status: 'done',
                      lines: newLines,
                      added,
                      removed,
                      durationSec: dur,
                    }
                  : ft
              ),
            };
            syncLiveTrace();
          }

          if (ev.type === 'done' && ev.payload) {
            return ev.payload;
          }
          return null;
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            sseBuffer += decoder.decode();
            if (sseBuffer.trim()) {
              for (const tailEvent of sseBuffer.split('\n\n')) {
                if (tailEvent.trim()) {
                  const maybeDone = processRawEvent(tailEvent);
                  if (maybeDone) finalPayload = maybeDone;
                }
              }
            }
            break;
          }
          sseBuffer += decoder.decode(value, { stream: true });

          const events = sseBuffer.split('\n\n');
          sseBuffer = events.pop() || '';

          for (const rawEvent of events) {
            const maybeDone = processRawEvent(rawEvent);
            if (maybeDone) finalPayload = maybeDone;
          }
        }

        if (!finalPayload) {
          throw new Error('Stream ended before completion.');
        }

        const updatedFiles: ProjectFilesMap = { ...preBuildFiles };
        const changedFilePaths: string[] = [];
        if (Array.isArray(finalPayload.files) && finalPayload.files.length > 0) {
          for (const f of finalPayload.files) {
            if (f.path && typeof f.content === 'string') {
              updatedFiles[f.path] = {
                language: f.language || 'text',
                content: f.content,
              };
              changedFilePaths.push(f.path);
            }
          }
        }

        const nextRequiredSecrets = new Set(activeProject.requiredSecrets || []);
        if (Array.isArray(finalPayload.requiredSecrets)) {
          for (const sec of finalPayload.requiredSecrets) {
            nextRequiredSecrets.add(sec.keyName);
            await upsertSecret(uid, {
              keyName: sec.keyName,
              provider: sec.provider,
              category: sec.category,
              rawValue: '',
              configuredByAi: true,
            });
          }
        }

        if (Array.isArray(finalPayload.collections)) {
          for (const col of finalPayload.collections) {
            const savedCol = await upsertAppCollection(uid, activeProject.id, {
              name: col.name,
              description: col.description,
              fields: col.fields,
              configuredByAi: true,
            });
            if (Array.isArray(col.seedRecords)) {
              for (const row of col.seedRecords.slice(0, 6)) {
                await addAppRecord(uid, activeProject.id, savedCol.id, row);
              }
            }
          }
        }

        if (Array.isArray(finalPayload.suggestedTasks)) {
          for (const t of finalPayload.suggestedTasks.slice(0, 8)) {
            await createProjectTask(uid, activeProject.id, {
              title: t.title,
              details: t.details,
              priority: t.priority,
            });
          }
        }

        const nextPlan =
          typeof finalPayload.planMarkdown === 'string' && finalPayload.planMarkdown.trim()
            ? finalPayload.planMarkdown
            : activeProject.planMarkdown;

        await updateProjectFilesAndState(uid, activeProject.id, {
          files: updatedFiles,
          entryFile: updatedFiles['index.html'] ? 'index.html' : activeProject.entryFile,
          requiredSecrets: Array.from(nextRequiredSecrets),
          planMarkdown: nextPlan,
          activeMode: runMode,
          selectedModel,
        });

        const savedAssistantMsg = await addProjectMessage(uid, activeProject.id, {
          role: 'assistant',
          mode: runMode,
          modelId: finalPayload.modelId || selectedModel,
          modelAuthor: finalPayload.modelMaker || modelSpec.maker,
          content: finalPayload.reply || 'Done.',
          summary: finalPayload.summary || 'Completed.',
        });

        const totalElapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const computedCost = calculateRunCreditCost(selectedModel, totalElapsed);
        let chargedCredits = computedCost;

        // Deduct model + 20s duration credits after completion & advance any pending friend referral
        try {
          const spendRes = await spendCreditAndAdvanceReferral(
            uid,
            profile.displayName,
            computedCost
          );
          setCreditWallet(spendRes.wallet);
          chargedCredits = spendRes.creditsCharged;
          if (spendRes.wallet.referredByCode) {
            const prog = await getMyReferralProgress(uid);
            setMyReferralProgress(prog);
          }
        } catch (creditErr) {
          console.error('Credit update warning:', creditErr);
        }

        const completedState: AgentLiveRunState = {
          ...liveTrace,
          active: false,
          phase: 'done',
          elapsedSec: totalElapsed,
          creditsUsed: chargedCredits,
          narrationText: liveTrace.narrationText || finalPayload?.reply || 'Done.',
          collectionsCount: finalPayload?.collections?.length || 0,
          secretsCount: finalPayload?.requiredSecrets?.length || 0,
        };
        setMessageTraces((mt) => ({
          ...mt,
          [savedAssistantMsg.id]: completedState,
        }));
        setLiveRuns((prev) => {
          const next = { ...prev };
          delete next[runId];
          return next;
        });

        setActiveStreamingFile(null);
        setStreamingFiles(null);

        await Promise.all([refreshGlobalData(), refreshProjectDetails(activeProject.id)]);

        if (changedFilePaths.length > 0) {
          saveCheckpoint(promptText.slice(0, 60) || 'AI Build', preBuildFiles);
          setPendingDiffReview({
            changedFiles: changedFilePaths,
            previousFiles: preBuildFiles,
          });
        }

        if (runMode === 'build' && changedFilePaths.length > 0) {
          setTimeout(() => {
            setStudioTab('preview');
          }, 700);
        } else if (runMode === 'plan') {
          setStudioTab('plan');
        } else if (runMode === 'task') {
          setStudioTab('tasks');
        }
      } catch (err) {
        setActiveStreamingFile(null);
        setStreamingFiles(null);
        if (err instanceof DOMException && err.name === 'AbortError') {
          setLiveRuns((prev) => {
            const cur = prev[runId];
            if (!cur) return prev;
            return {
              ...prev,
              [runId]: {
                ...cur,
                active: false,
                stopped: true,
                phase: 'done',
                narrationText:
                  cur.narrationText || 'Stopped. Anything already changed is still in the editor.',
              },
            };
          });
        } else {
          setAgentError(err instanceof Error ? err.message : 'Agent error occurred.');
          setLiveRuns((prev) => {
            const cur = prev[runId];
            if (!cur) return prev;
            return {
              ...prev,
              [runId]: { ...cur, active: false, phase: 'done' },
            };
          });
        }
      } finally {
        abortControllerRef.current = null;
        setGenerating(false);
        setActiveRunId(null);
      }
    },
    [
      activeProject,
      promptInput,
      pendingAttachments,
      activeMode,
      generating,
      selectedModel,
      uid,
      messages,
      collections,
      secrets,
      tasks,
      profile.displayName,
      refreshCredits,
      refreshProjectDetails,
      refreshGlobalData,
      saveCheckpoint,
    ]
  );

  // Auto-run queued landing-page files + prompt once workspace loads
  useEffect(() => {
    if (!activeProject) return;

    const hasPendingFiles = Boolean(initialFiles && initialFiles.length > 0);
    if (hasPendingFiles && !initialFilesProcessedRef.current) {
      initialFilesProcessedRef.current = true;
      const queuedFiles = [...(initialFiles || [])];
      const queuedPrompt = initialPrompt;
      onConsumeInitialFiles?.();
      if (queuedPrompt && !autoPromptRanRef.current) {
        autoPromptRanRef.current = true;
        onConsumeInitialPrompt();
      }
      (async () => {
        const uploaded = await handleAttachFiles(queuedFiles);
        if (queuedPrompt) {
          setPendingAttachments([]);
          await runAgentTurn(queuedPrompt, 'build', uploaded);
        }
      })();
      return;
    }

    if (initialPrompt && !autoPromptRanRef.current) {
      autoPromptRanRef.current = true;
      const queued = initialPrompt;
      onConsumeInitialPrompt();
      runAgentTurn(queued, 'build');
    }
  }, [
    initialPrompt,
    initialFiles,
    activeProject,
    onConsumeInitialPrompt,
    onConsumeInitialFiles,
    handleAttachFiles,
    runAgentTurn,
  ]);

  const handleSaveCurrentFile = async () => {
    if (!activeProject || !selectedFilePath) return;
    const nextFiles: ProjectFilesMap = {
      ...activeProject.files,
      [selectedFilePath]: {
        language: activeProject.files[selectedFilePath]?.language || 'text',
        content: codeDraft,
      },
    };
    await updateProjectFilesAndState(uid, activeProject.id, { files: nextFiles });
    await refreshGlobalData();
  };

  const handleRevertBuildDiff = async () => {
    if (!activeProject || !pendingDiffReview) return;
    await updateProjectFilesAndState(uid, activeProject.id, {
      files: pendingDiffReview.previousFiles,
    });
    setPendingDiffReview(null);
    await refreshGlobalData();
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newFileName.trim()) return;
    const clean = newFileName.trim();
    const ext = clean.split('.').pop() || 'txt';
    const langMap: Record<string, string> = {
      html: 'html',
      css: 'css',
      js: 'javascript',
      json: 'json',
      md: 'markdown',
    };
    const nextFiles: ProjectFilesMap = {
      ...activeProject.files,
      [clean]: { language: langMap[ext] || 'text', content: '' },
    };
    await updateProjectFilesAndState(uid, activeProject.id, { files: nextFiles });
    setNewFileName('');
    setSelectedFilePath(clean);
    await refreshGlobalData();
  };

  const handleExportZip = async () => {
    if (!activeProject) return;
    const zip = new JSZip();
    for (const [p, f] of Object.entries(activeProject.files || {})) {
      zip.file(p, f.content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'huglies-app'}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const missingSecrets = (activeProject?.requiredSecrets || []).filter((key) => {
    const found = secrets.find((s) => s.keyName === key);
    return !found || !found.hasValue;
  });

  const handleQuickSaveSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSecretKey || !quickSecretVal.trim()) return;
    const existing = secrets.find((s) => s.keyName === quickSecretKey);
    await upsertSecret(uid, {
      keyName: quickSecretKey,
      provider: existing?.provider || 'API Integration',
      category: existing?.category || 'custom',
      rawValue: quickSecretVal.trim(),
      configuredByAi: true,
    });
    setQuickSecretKey(null);
    setQuickSecretVal('');
    await refreshGlobalData();
  };

  const handleRestoreCheckpoint = async (chk: ProjectCheckpoint) => {
    if (!activeProject) return;
    saveCheckpoint(`Before restoring "${chk.label}"`, activeProject.files);
    await updateProjectFilesAndState(uid, activeProject.id, { files: chk.files });
    setHistoryOpen(false);
    await refreshGlobalData();
  };

  const handlePublishLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setPublishing(true);
    setPublishError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Please sign in again to deploy your live app.');
      }
      const cleanSlug = slugifyName(publishSlug);
      await syncPublishedDataToFirestore(uid, activeProject.id).catch(() => {});
      const currentCols = await listAppCollections(uid, activeProject.id);
      const seedData = await Promise.all(
        currentCols.map(async (col) => {
          const rows = await listAppRecords(uid, activeProject.id, col.id);
          return {
            name: col.name,
            description: col.description,
            fieldNames: col.fieldNames,
            records: rows.map((r) => ({ id: r.id, payload: r.payload })),
          };
        })
      );

      const html = assembleHtmlBundle(activeProject.files, activeProject.entryFile, {
        title: publishTitle.trim() || activeProject.name,
        description: publishDesc.trim() || activeProject.description,
        standalone: true,
        slug: cleanSlug,
      });
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          slug: cleanSlug,
          projectId: activeProject.id,
          projectName: activeProject.name,
          title: publishTitle.trim() || activeProject.name,
          description: publishDesc.trim() || activeProject.description,
          html,
          seedData,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Publish failed.');
      }
      setPublishSlug(cleanSlug);
      setPublishedUrl(`${window.location.origin}${data.livePath}`);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Could not publish app.');
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublishLive = async () => {
    if (!publishSlug) return;
    setPublishing(true);
    setPublishError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const clean = slugifyName(publishSlug);
      const res = await fetch(`/api/publish/${encodeURIComponent(clean)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to unpublish.');
      }
      setPublishedUrl('');
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Unpublish failed.');
    } finally {
      setPublishing(false);
    }
  };

  const activeRun = activeRunId ? liveRuns[activeRunId] || null : null;
  const stoppedOrPendingRuns = Object.values(liveRuns).filter((r) => r.id !== activeRunId);
  const codeLines = codeDraft.split('\n');

  return (
    <div className="h-screen bg-black text-white flex overflow-hidden">
      {/* Left Navigation Sidebar */}
      <aside className="w-60 border-r border-zinc-900 bg-zinc-950 flex flex-col justify-between shrink-0 overflow-y-auto">
        <div>
          <div className="h-14 px-4 border-b border-zinc-900 flex items-center justify-between">
            <button
              type="button"
              onClick={onBackToLanding}
              className="font-display text-sm font-bold text-white tracking-tight hover:text-zinc-300 transition-colors cursor-pointer"
            >
              Huglies AI Code v.73
            </button>
          </div>

          <div className="p-3 border-b border-zinc-900">
            <label className="block text-[11px] text-zinc-500 mb-1.5">Active Project</label>
            <select
              value={activeProject?.id || ''}
              onChange={(e) => {
                setActiveProjectId(e.target.value);
                setSection('studio');
              }}
              className="w-full px-2.5 py-2 text-xs font-medium bg-black border border-zinc-800 rounded-lg text-white outline-none focus:border-white"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <nav className="p-2.5 space-y-1">
            <button
              type="button"
              onClick={() => setSection('studio')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'studio'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>Workspace Studio</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('projects')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'projects'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <FolderKanban className="w-4 h-4" />
                <span>Projects</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-70">
                {projects.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('data')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'data'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Database className="w-4 h-4" />
                <span>Real App Data</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-70">
                {collections.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('secrets')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'secrets'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <KeyRound className="w-4 h-4" />
                <span>Secrets Vault</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-70">
                {secrets.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('uploads')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'uploads'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Upload className="w-4 h-4" />
                <span>Uploads</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-70">
                {projectUploads.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('backup')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                section === 'backup'
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Cloud className="w-4 h-4" />
                <span>Cloud Backup</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-70">
                {backups.length}
              </span>
            </button>
          </nav>
        </div>

        <div className="p-3 border-t border-zinc-900 space-y-2.5">
          {(() => {
            const today = getTodayUtcDay();
            const dailyLeft = creditWallet
              ? creditWallet.lastResetDay < today
                ? DAILY_CREDITS_LIMIT
                : creditWallet.dailyRemaining
              : DAILY_CREDITS_LIMIT;
            const bonusLeft = creditWallet?.bonusCredits || 0;
            const totalLeft = dailyLeft + bonusLeft;
            return (
              <button
                type="button"
                onClick={() => setCreditsModalOpen(true)}
                className="w-full text-left p-2.5 rounded-lg border border-zinc-800 hover:border-white bg-black transition-colors cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">Credits Remaining</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-white">
                    <Gift className="w-3 h-3" />
                    <span>+15 Refer</span>
                  </span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-sm font-bold text-white tabular-nums">
                    {totalLeft} credits
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                    {dailyLeft}/20 daily{bonusLeft > 0 ? ` + ${bonusLeft}` : ''}
                  </span>
                </div>
              </button>
            );
          })()}
          <div className="px-2">
            <p className="text-xs font-medium text-white truncate">{profile.displayName}</p>
            <p className="text-[11px] font-mono text-zinc-500 truncate">
              @{profile.workspaceHandle} · {profile.lastBackupLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
          <div className="pt-2.5 border-t border-zinc-900 px-1">
            <p className="text-[11px] leading-relaxed text-zinc-300">
              &ldquo;In the beginning was the Word, and the Word was with God, and the Word was God.&rdquo;
            </p>
            <p className="text-[10px] font-mono text-zinc-400 mt-1">John 1:1</p>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {section === 'studio' && activeProject ? (
          <div className="flex-1 flex min-h-0 overflow-hidden select-none sm:select-auto">
            {/* Resizable Agent & Mode Panel */}
            <div
              style={{ width: `${agentPaneWidth}px` }}
              className="flex flex-col bg-black shrink-0"
            >
              {/* Mode Switcher + Model Dropdown */}
              <div className="p-3 border-b border-zinc-900 space-y-2.5 bg-zinc-950">
                <div className="grid grid-cols-5 gap-1 p-1 bg-black border border-zinc-900 rounded-lg">
                  {MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setActiveMode(m)}
                      className={`py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                        activeMode === m
                          ? 'bg-white text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <ModelSelector value={selectedModel} onChange={setSelectedModel} compact />
                  <span className="text-[11px] text-zinc-500 truncate">
                    {MODE_DESCRIPTIONS[activeMode].writesFiles ? 'Writes Code' : 'Read Only'}
                  </span>
                </div>
              </div>

              {/* Inline API Key Setup Banner when Built App needs a key */}
              {missingSecrets.length > 0 && (
                <div className="px-3.5 py-2.5 border-b border-zinc-800 bg-zinc-950">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-300">
                      App requires key:{' '}
                      <code className="font-mono text-white">{missingSecrets[0]}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickSecretKey(missingSecrets[0])}
                      className="text-xs font-semibold text-black bg-white px-2.5 py-1 rounded hover:bg-zinc-200 cursor-pointer"
                    >
                      Set Key
                    </button>
                  </div>
                  {quickSecretKey && (
                    <form onSubmit={handleQuickSaveSecret} className="mt-2 flex gap-2">
                      <input
                        type="password"
                        required
                        value={quickSecretVal}
                        onChange={(e) => setQuickSecretVal(e.target.value)}
                        placeholder={`Paste ${quickSecretKey}...`}
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-black border border-zinc-700 rounded text-white outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 text-xs font-semibold bg-white text-black rounded cursor-pointer"
                      >
                        Save
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Messages + Live Streaming Feed */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.length === 0 && !activeRun && stoppedOrPendingRuns.length === 0 ? (
                  <div className="border border-zinc-900 bg-zinc-950 rounded-xl p-5 space-y-3">
                    <p className="text-xs text-zinc-400">Huglies AI Code v.73 · {activeProject.name}</p>
                    <p className="text-sm text-white font-medium leading-relaxed">
                      {MODE_DESCRIPTIONS[activeMode].summary}
                    </p>
                    <div className="pt-2 space-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPromptInput(
                            'Build a client invoice & Stripe payment tracker wired to Real Data and STRIPE_SECRET_KEY'
                          )
                        }
                        className="w-full text-left text-xs text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                      >
                        Build a client invoice &amp; Stripe payment tracker
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPromptInput(
                            'Create a sleek booking & waitlist manager with persistent customer records'
                          )
                        }
                        className="w-full text-left text-xs text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                      >
                        Create a booking &amp; waitlist manager with real data
                      </button>
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const trace = msg.role === 'assistant' ? messageTraces[msg.id] : undefined;
                    if (trace) {
                      return (
                        <AgentLiveTrace
                          key={msg.id}
                          run={trace}
                          onInspectFile={(filePath) => {
                            setSelectedFilePath(filePath);
                            setStudioTab('code');
                          }}
                        />
                      );
                    }
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-xl p-3.5 text-sm leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-zinc-900 text-white ml-6 border border-zinc-800'
                            : 'bg-zinc-950 text-zinc-200 border border-zinc-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 mb-1.5">
                          <span className="capitalize">
                            {msg.role === 'user' ? 'You' : `${msg.modelId}`} · {msg.mode} mode
                          </span>
                          <span>{msg.modelAuthor}</span>
                        </div>
                        <div className="whitespace-pre-wrap break-words text-xs leading-relaxed">
                          {msg.content}
                        </div>
                      </div>
                    );
                  })
                )}

                {stoppedOrPendingRuns.map((run) => (
                  <AgentLiveTrace
                    key={run.id}
                    run={run}
                    onInspectFile={(filePath) => {
                      setSelectedFilePath(filePath);
                      setStudioTab('code');
                    }}
                  />
                ))}

                {activeRun && (
                  <AgentLiveTrace
                    run={activeRun}
                    onInspectFile={(filePath) => {
                      setSelectedFilePath(filePath);
                      setStudioTab('code');
                    }}
                  />
                )}

                {agentError && (
                  <div className="rounded-xl p-3.5 border border-red-900 bg-red-950/30 text-xs text-red-200">
                    {agentError}
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Diff Review Bar above Input Box */}
              {pendingDiffReview && !generating && (
                <div className="px-3 py-2 border-t border-zinc-900 bg-zinc-950 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFilePath(pendingDiffReview.changedFiles[0] || 'index.html');
                      setStudioTab('code');
                    }}
                    className="text-xs text-zinc-300 hover:text-white truncate cursor-pointer"
                  >
                    &gt; {pendingDiffReview.changedFiles.length} file
                    {pendingDiffReview.changedFiles.length === 1 ? '' : 's'} changed{' '}
                    <span className="font-mono text-zinc-500 ml-1">
                      {pendingDiffReview.changedFiles.join(', ')}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleRevertBuildDiff}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white border border-zinc-800 rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Revert</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingDiffReview(null);
                        setStudioTab('preview');
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white text-black rounded hover:bg-zinc-200 cursor-pointer"
                    >
                      Accept
                    </button>
                  </div>
                </div>
              )}

              {/* Prompt Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runAgentTurn();
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setComposerDragging(true);
                }}
                onDragLeave={() => setComposerDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setComposerDragging(false);
                  if (e.dataTransfer.files?.length) {
                    handleAttachFiles(e.dataTransfer.files);
                  }
                }}
                className="p-3 border-t border-zinc-900 bg-zinc-950"
              >
                <div
                  className={`border rounded-xl p-3 transition-colors ${
                    composerDragging
                      ? 'border-white bg-zinc-900/70'
                      : 'border-zinc-800 focus-within:border-white bg-black'
                  }`}
                >
                  {(pendingAttachments.length > 0 || uploadingAttachments) && (
                    <div className="flex flex-wrap items-center gap-1.5 mb-2.5 pb-2.5 border-b border-zinc-900">
                      {pendingAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-800 bg-zinc-950 text-[11px] text-zinc-200 max-w-[210px]"
                        >
                          {att.kind === 'image' ? (
                            <img
                              src={att.url}
                              alt={att.name}
                              className="w-4 h-4 rounded object-cover shrink-0"
                            />
                          ) : att.kind === 'video' ? (
                            <Film className="w-3 h-3 text-zinc-400 shrink-0" />
                          ) : att.kind === 'zip' ? (
                            <Archive className="w-3 h-3 text-zinc-400 shrink-0" />
                          ) : (
                            <FileCode2 className="w-3 h-3 text-zinc-400 shrink-0" />
                          )}
                          <span className="truncate" title={att.name}>
                            {att.name}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                            {formatFileSize(att.sizeBytes)}
                          </span>
                          {att.kind === 'zip' && (
                            <button
                              type="button"
                              disabled={extractingZipId === att.id}
                              onClick={() => handleExtractAttachedZip(att)}
                              className="px-1.5 py-0.5 text-[10px] bg-white text-black rounded font-medium hover:bg-zinc-200 cursor-pointer shrink-0"
                            >
                              {extractingZipId === att.id ? '...' : 'Extract'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAttachments((prev) =>
                                prev.filter((item) => item.id !== att.id)
                              )
                            }
                            title="Remove attachment"
                            className="text-zinc-500 hover:text-white cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      {uploadingAttachments && (
                        <span className="text-[11px] font-mono text-zinc-400">
                          Uploading...
                        </span>
                      )}
                    </div>
                  )}

                  <textarea
                    rows={3}
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        runAgentTurn();
                      }
                    }}
                    placeholder={`Describe what to ${activeMode}, or drop files, pics, ZIPs, or videos...`}
                    className="w-full bg-transparent text-xs text-white placeholder-zinc-500 resize-none outline-none leading-relaxed"
                  />
                  <div className="flex items-center justify-between gap-2 pt-2 mt-2 border-t border-zinc-900">
                    <div className="flex items-center gap-2 text-[11px] text-zinc-500 min-w-0">
                      <span className="truncate">
                        {generating ? 'Streaming live...' : 'Enter to send'}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                        {getModelOption(selectedModel).creditsPer20s} cr/20s
                      </span>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => setCreditsModalOpen(true)}
                        className="font-mono text-zinc-300 hover:text-white cursor-pointer tabular-nums shrink-0"
                      >
                        {creditWallet
                          ? (creditWallet.lastResetDay < getTodayUtcDay()
                              ? DAILY_CREDITS_LIMIT
                              : creditWallet.dailyRemaining) + creditWallet.bonusCredits
                          : DAILY_CREDITS_LIMIT}{' '}
                        left
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={generating || uploadingAttachments}
                        onClick={() => composerFileInputRef.current?.click()}
                        title="Upload files, pics, ZIPs, or videos"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-zinc-800 hover:border-white text-zinc-300 hover:text-white text-xs rounded-lg disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Upload</span>
                      </button>
                      <input
                        ref={composerFileInputRef}
                        type="file"
                        multiple
                        accept={WORKSPACE_ACCEPT_ATTR}
                        onChange={(e) => {
                          if (e.target.files) handleAttachFiles(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                      {generating ? (
                        <button
                          type="button"
                          onClick={handleStopGeneration}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-zinc-900 border border-zinc-700 text-white text-xs font-semibold rounded-lg hover:border-white transition-colors cursor-pointer"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={
                            uploadingAttachments ||
                            (!promptInput.trim() && pendingAttachments.length === 0)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white text-black text-xs font-semibold rounded-lg hover:bg-zinc-200 disabled:opacity-40 transition-colors cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>Run</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </form>
            </div>

            {/* Draggable Split Handle (<->) */}
            <div
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize panels"
              onMouseDown={() => setIsResizingPane(true)}
              className={`w-1.5 relative group cursor-col-resize flex items-center justify-center border-x border-zinc-900 transition-colors shrink-0 ${
                isResizingPane ? 'bg-white/20' : 'bg-zinc-950 hover:bg-zinc-800'
              }`}
            >
              <div className="w-5 h-8 rounded bg-zinc-900 border border-zinc-700 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity pointer-events-none">
                <GripVertical className="w-3 h-3 text-zinc-200" />
              </div>
            </div>

            {/* Right Workspace Viewport: Preview / Code / Tasks / Plan */}
            <div
              className={`flex-1 flex flex-col min-w-0 bg-black ${
                isResizingPane ? 'pointer-events-none select-none' : ''
              }`}
            >
              <div className="h-14 px-4 border-b border-zinc-900 flex items-center justify-between gap-4 bg-zinc-950 shrink-0">
                <div className="flex items-center gap-1 bg-black p-1 rounded-lg border border-zinc-900">
                  <button
                    type="button"
                    onClick={() => setStudioTab('preview')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      studioTab === 'preview'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioTab('code')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      studioTab === 'code'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>{activeStreamingFile ? 'Code (Writing)' : 'Code'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioTab('tasks')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      studioTab === 'tasks'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <ListTodo className="w-3.5 h-3.5" />
                    <span>Tasks ({tasks.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioTab('plan')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      studioTab === 'plan'
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Plan</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSection('data')}
                    className="px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white border border-zinc-800 rounded-lg transition-colors cursor-pointer"
                  >
                    Data ({collections.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white border border-zinc-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>History ({checkpoints.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportZip}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white border border-zinc-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>ZIP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPublishOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Publish</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden">
                {studioTab === 'preview' && (
                  <LivePreview
                    uid={uid}
                    projectId={activeProject.id}
                    files={displayedFiles}
                    entryFile={activeProject.entryFile}
                    collections={collections}
                    secrets={secrets}
                    onDataMutated={async () => {
                      await refreshProjectDetails(activeProject.id);
                      await pushFirestoreDataToPublished(uid, activeProject.id);
                    }}
                    onFixRuntimeError={(errSummary) => {
                      setActiveMode('build');
                      runAgentTurn(
                        `Fix this runtime error observed in the live app preview:\n${errSummary}`,
                        'build'
                      );
                    }}
                  />
                )}

                {studioTab === 'code' && (
                  <div className="flex h-full">
                    <div className="w-56 border-r border-zinc-900 bg-zinc-950 p-3 flex flex-col justify-between">
                      <div>
                        <p className="text-[11px] text-zinc-500 mb-2">Project Files</p>
                        <div className="space-y-1">
                          {Object.keys(displayedFiles).map((filePath) => {
                            const isWritingNow = activeStreamingFile === filePath;
                            return (
                              <button
                                key={filePath}
                                type="button"
                                onClick={() => setSelectedFilePath(filePath)}
                                className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-mono rounded truncate cursor-pointer ${
                                  selectedFilePath === filePath
                                    ? 'bg-white text-black font-semibold'
                                    : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
                                }`}
                              >
                                <span className="truncate">{filePath}</span>
                                {isWritingNow && (
                                  <span className="text-[10px] opacity-75 ml-1">live</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <form onSubmit={handleCreateFile} className="pt-3 border-t border-zinc-900 space-y-2">
                        <input
                          type="text"
                          value={newFileName}
                          onChange={(e) => setNewFileName(e.target.value)}
                          placeholder="new-file.js"
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-black border border-zinc-800 rounded text-white outline-none"
                        />
                        <button
                          type="submit"
                          className="w-full py-1.5 text-xs border border-zinc-700 hover:border-white text-zinc-300 hover:text-white rounded cursor-pointer"
                        >
                          Add File
                        </button>
                      </form>
                    </div>

                    <div className="flex-1 flex flex-col bg-black min-w-0">
                      <div className="h-10 px-4 border-b border-zinc-900 flex items-center justify-between shrink-0">
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-xs text-zinc-300">{selectedFilePath}</span>
                          {activeStreamingFile === selectedFilePath && (
                            <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                              Streaming {codeLines.length} lines...
                            </span>
                          )}
                          {!streamingFiles &&
                            pendingDiffReview?.changedFiles.includes(selectedFilePath) && (
                              <span className="font-mono text-[11px] text-emerald-400">
                                +diff highlight
                              </span>
                            )}
                        </div>
                        {!streamingFiles && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingRawCode((prev) => !prev)}
                              className="px-2.5 py-1 text-xs text-zinc-300 hover:text-white border border-zinc-800 rounded cursor-pointer"
                            >
                              {editingRawCode ? 'Highlighted View' : 'Edit Raw'}
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveCurrentFile}
                              className="px-3 py-1 text-xs font-semibold bg-white text-black rounded hover:bg-zinc-200 cursor-pointer"
                            >
                              Save File
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Syntax + green diff highlighted stream/diff view, or editable raw textarea */}
                      {streamingFiles || !editingRawCode ? (
                        <div
                          ref={codeStreamScrollRef}
                          className="flex-1 overflow-auto py-3 bg-black font-mono text-xs leading-relaxed"
                        >
                          {(() => {
                            const fileLang =
                              displayedFiles[selectedFilePath]?.language ||
                              selectedFilePath.split('.').pop() ||
                              'text';
                            const prevContent = pendingDiffReview?.previousFiles[selectedFilePath]?.content;
                            const isDiffFile =
                              activeStreamingFile === selectedFilePath ||
                              Boolean(pendingDiffReview?.changedFiles.includes(selectedFilePath));
                            const changedSet = isDiffFile
                              ? computeChangedLineIndices(prevContent, codeDraft)
                              : new Set<number>();

                            return codeLines.map((lineText, idx) => {
                              const isHighlighted =
                                activeStreamingFile === selectedFilePath || changedSet.has(idx);
                              return (
                                <div
                                  key={idx}
                                  className={`flex px-4 ${
                                    isHighlighted
                                      ? 'bg-emerald-950/35 border-l-2 border-emerald-400/70'
                                      : 'border-l-2 border-transparent'
                                  }`}
                                >
                                  <span className="w-10 shrink-0 text-right pr-4 text-zinc-600 select-none tabular-nums">
                                    {idx + 1}
                                  </span>
                                  <span className="whitespace-pre-wrap break-all">
                                    {renderHighlightedLine(lineText, fileLang)}
                                  </span>
                                </div>
                              );
                            });
                          })()}
                        </div>
                      ) : (
                        <textarea
                          value={codeDraft}
                          onChange={(e) => setCodeDraft(e.target.value)}
                          spellCheck={false}
                          className="flex-1 w-full p-4 bg-black text-zinc-200 font-mono text-xs leading-relaxed resize-none outline-none"
                        />
                      )}
                    </div>
                  </div>
                )}

                {studioTab === 'tasks' && (
                  <div className="h-full overflow-y-auto p-6 space-y-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-lg font-semibold text-white">Task Mode Queue</h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Add tasks manually, generate them via Task Mode, or click Build Task to
                          implement immediately.
                        </p>
                      </div>
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newTaskTitle.trim()) return;
                        await createProjectTask(uid, activeProject.id, {
                          title: newTaskTitle.trim(),
                          details: 'Created manually in Task Mode',
                          priority: 'medium',
                        });
                        setNewTaskTitle('');
                        await refreshProjectDetails(activeProject.id);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        placeholder="Add a concrete engineering task..."
                        className="flex-1 px-3.5 py-2 text-xs bg-zinc-950 border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Task</span>
                      </button>
                    </form>

                    <div className="space-y-2.5">
                      {tasks.length === 0 ? (
                        <div className="border border-zinc-900 bg-zinc-950 rounded-xl p-10 text-center text-xs text-zinc-500">
                          No tasks queued yet. Switch the left panel to Task Mode or add one above.
                        </div>
                      ) : (
                        tasks.map((task) => (
                          <div
                            key={task.id}
                            className="border border-zinc-800 bg-zinc-950 rounded-xl p-4 flex items-start justify-between gap-4"
                          >
                            <div className="flex items-start gap-3">
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextStatus =
                                    task.status === 'completed' ? 'pending' : 'completed';
                                  await updateProjectTaskStatus(
                                    uid,
                                    activeProject.id,
                                    task.id,
                                    nextStatus
                                  );
                                  await refreshProjectDetails(activeProject.id);
                                }}
                                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${
                                  task.status === 'completed'
                                    ? 'bg-white border-white text-black'
                                    : 'border-zinc-600'
                                }`}
                              >
                                {task.status === 'completed' && <Check className="w-3 h-3" />}
                              </button>
                              <div>
                                <p
                                  className={`text-sm font-medium ${
                                    task.status === 'completed'
                                      ? 'line-through text-zinc-500'
                                      : 'text-white'
                                  }`}
                                >
                                  {task.title}
                                </p>
                                <p className="text-xs text-zinc-400 mt-1">{task.details}</p>
                                <span className="text-[11px] font-mono text-zinc-500 mt-1.5 block">
                                  {task.priority} priority · {task.status}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {task.status !== 'completed' && (
                                <button
                                  type="button"
                                  disabled={generating}
                                  onClick={async () => {
                                    await updateProjectTaskStatus(
                                      uid,
                                      activeProject.id,
                                      task.id,
                                      'in_progress'
                                    );
                                    setActiveMode('build');
                                    await runAgentTurn(
                                      `Implement this queued task cleanly: ${task.title}. Details: ${task.details}`,
                                      'build'
                                    );
                                    await updateProjectTaskStatus(
                                      uid,
                                      activeProject.id,
                                      task.id,
                                      'completed'
                                    );
                                    await refreshProjectDetails(activeProject.id);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                                >
                                  <span>Build Task</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteProjectTask(uid, activeProject.id, task.id);
                                  await refreshProjectDetails(activeProject.id);
                                }}
                                className="p-1.5 text-zinc-500 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {studioTab === 'plan' && (
                  <div className="h-full overflow-y-auto p-6 space-y-5">
                    <div className="flex items-center justify-between border-b border-zinc-900 pb-4">
                      <div>
                        <h2 className="text-lg font-semibold text-white">Architecture Plan</h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Generated in Plan Mode. Review and execute directly into Build Mode.
                        </p>
                      </div>
                      {activeProject.planMarkdown && (
                        <button
                          type="button"
                          disabled={generating}
                          onClick={() => {
                            setActiveMode('build');
                            runAgentTurn(
                              `Build the full application following this approved plan:\n\n${activeProject.planMarkdown}`,
                              'build'
                            );
                          }}
                          className="px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                        >
                          Build from Plan
                        </button>
                      )}
                    </div>

                    {activeProject.planMarkdown ? (
                      <pre className="whitespace-pre-wrap font-sans text-sm text-zinc-200 leading-relaxed bg-zinc-950 border border-zinc-800 rounded-xl p-6">
                        {activeProject.planMarkdown}
                      </pre>
                    ) : (
                      <div className="border border-zinc-900 bg-zinc-950 rounded-xl p-12 text-center text-sm text-zinc-500">
                        No plan generated yet. Switch to Plan Mode on the left and describe your
                        application architecture.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {section === 'projects' && (
          <div className="flex-1 overflow-y-auto">
            <ProjectsView
              uid={uid}
              projects={projects}
              activeProjectId={activeProject?.id || ''}
              defaultModel={profile.defaultModel}
              onSelectProject={(id) => {
                setActiveProjectId(id);
                setSection('studio');
              }}
              onProjectsChanged={refreshGlobalData}
            />
          </div>
        )}

        {section === 'data' && activeProject && (
          <div className="flex-1 overflow-y-auto">
            <RealDataView
              uid={uid}
              project={activeProject}
              collections={collections}
              onRefreshCollections={() => refreshProjectDetails(activeProject.id)}
            />
          </div>
        )}

        {section === 'secrets' && (
          <div className="flex-1 overflow-y-auto">
            <SecretsVaultView
              uid={uid}
              secrets={secrets}
              onSecretsChanged={refreshGlobalData}
            />
          </div>
        )}

        {section === 'uploads' && activeProject && (
          <div className="flex-1 overflow-y-auto">
            <UploadPanel
              projectId={activeProject.id}
              projectName={activeProject.name}
              projectFiles={activeProject.files}
              uploads={projectUploads}
              onRefreshUploads={() => refreshUploads(activeProject.id)}
              onMergeProjectFiles={async (nextFiles, openFilePath) => {
                await updateProjectFilesAndState(uid, activeProject.id, {
                  files: nextFiles,
                  entryFile: nextFiles['index.html'] ? 'index.html' : activeProject.entryFile,
                });
                await refreshGlobalData();
                if (openFilePath) setSelectedFilePath(openFilePath);
                setSection('studio');
                setStudioTab('code');
              }}
              onAttachToPrompt={(asset) => {
                const payload = buildPayloadFromExistingAsset(asset);
                setPendingAttachments((prev) =>
                  prev.some((p) => p.id === payload.id) ? prev : [...prev, payload]
                );
                setSection('studio');
              }}
            />
          </div>
        )}

        {section === 'backup' && (
          <div className="flex-1 overflow-y-auto">
            <CloudBackupView
              uid={uid}
              profile={profile}
              projects={projects}
              secrets={secrets}
              collectionsCount={collections.length}
              backups={backups}
              onRefreshAll={async () => {
                await Promise.all([refreshGlobalData(), onRefreshProfile()]);
              }}
            />
          </div>
        )}
      </div>

      {/* Version History Checkpoints Modal */}
      {historyOpen && activeProject && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg border border-zinc-800 bg-zinc-950 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-zinc-900 pb-3">
              <div>
                <h2 className="text-base font-semibold text-white">Version History</h2>
                <p className="text-xs text-zinc-400">
                  Automatic pre-build checkpoints for {activeProject.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="p-1 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => saveCheckpoint('Manual Checkpoint', activeProject.files)}
                className="px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
              >
                Save Checkpoint Now
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-zinc-900 border border-zinc-900 rounded-xl">
              {checkpoints.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  Checkpoints are created automatically before every AI build, or manually above.
                </div>
              ) : (
                checkpoints.map((chk) => (
                  <div key={chk.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{chk.label}</p>
                      <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                        {chk.createdAt} · {chk.fileCount} files
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreCheckpoint(chk)}
                      className="px-3 py-1 text-xs border border-zinc-700 hover:border-white text-white rounded-lg shrink-0 cursor-pointer"
                    >
                      Restore
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Production Readiness & Live Publish Modal */}
      {publishOpen && activeProject && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl border border-zinc-800 bg-zinc-950 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-zinc-900 pb-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Publish Production App
                </h2>
                <p className="text-xs text-zinc-400">
                  Run readiness checks, set SEO metadata, and deploy to a live shareable URL.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPublishOpen(false)}
                className="p-1 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Readiness Checklist */}
            <div className="border border-zinc-900 bg-black rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-zinc-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Entry HTML bundle ready ({Object.keys(activeProject.files || {}).length} files)
                </span>
              </div>
              <div className="flex items-center gap-2 text-zinc-200">
                {missingSecrets.length === 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span>
                  {missingSecrets.length === 0
                    ? 'All required API & Stripe secrets configured'
                    : `Pending secrets in Vault: ${missingSecrets.join(', ')}`}
                </span>
              </div>
              <div className="flex items-center gap-2 text-zinc-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{collections.length} Real Data collection(s) linked</span>
              </div>
            </div>

            {publishError && (
              <div className="p-3 rounded-lg border border-red-900 bg-red-950/40 text-xs text-red-200">
                {publishError}
              </div>
            )}

            <form onSubmit={handlePublishLive} className="space-y-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Live App URL Slug</label>
                <div className="flex items-center bg-black border border-zinc-800 focus-within:border-white rounded-lg overflow-hidden">
                  <span className="px-3 text-xs font-mono text-zinc-500 border-r border-zinc-900">
                    /p/
                  </span>
                  <input
                    type="text"
                    required
                    value={publishSlug}
                    onChange={(e) => setPublishSlug(e.target.value.toLowerCase())}
                    placeholder="my-production-app"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-transparent text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">SEO Page Title</label>
                <input
                  type="text"
                  required
                  value={publishTitle}
                  onChange={(e) => setPublishTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">SEO Meta Description</label>
                <input
                  type="text"
                  value={publishDesc}
                  onChange={(e) => setPublishDesc(e.target.value)}
                  placeholder="Concise description for search & social cards"
                  className="w-full px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                {publishedUrl ? (
                  <button
                    type="button"
                    onClick={handleUnpublishLive}
                    disabled={publishing}
                    className="px-3 py-2 text-xs text-red-300 border border-red-900 hover:border-red-500 rounded-lg cursor-pointer"
                  >
                    Unpublish
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-500">
                    Hosted instantly by Huglies Technologies
                  </span>
                )}
                <button
                  type="submit"
                  disabled={publishing}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{publishing ? 'Deploying...' : publishedUrl ? 'Update Live App' : 'Deploy Live App'}</span>
                </button>
              </div>
            </form>

            {publishedUrl && (
              <div className="p-4 rounded-xl border border-emerald-900 bg-emerald-950/25 space-y-2.5">
                <p className="text-xs font-medium text-emerald-300">Live Production URL Ready</p>
                <div className="flex items-center justify-between gap-2 bg-black border border-zinc-800 rounded-lg px-3 py-2">
                  <span className="font-mono text-xs text-white truncate">{publishedUrl}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(publishedUrl);
                        setCopiedUrl(true);
                        setTimeout(() => setCopiedUrl(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-zinc-700 hover:border-white text-white rounded cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
                    </button>
                    <a
                      href={publishedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white text-black rounded hover:bg-zinc-200"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Daily Credits & Referral Program Modal */}
      {creditsModalOpen && creditWallet && (
        <CreditsModal
          uid={uid}
          displayName={profile.displayName}
          wallet={creditWallet}
          referrals={referrals}
          myProgress={myReferralProgress}
          onClose={() => setCreditsModalOpen(false)}
          onRefreshCredits={async () => {
            await refreshCredits();
          }}
          onWalletUpdated={(nextWallet) => setCreditWallet(nextWallet)}
        />
      )}
    </div>
  );
};
