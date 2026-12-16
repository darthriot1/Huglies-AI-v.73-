export type ModelId =
  | 'jarvis-1.1-flash'
  | 'huglies-1.1-nano'
  | 'huglies-1.6-elite'
  | 'huglies-1.9-max';

export type WorkspaceMode = 'build' | 'task' | 'chat' | 'ask' | 'plan';

export const CREDIT_INTERVAL_SECONDS = 20;

export interface AiModelOption {
  id: ModelId;
  name: string;
  maker: string;
  group: 'Hipe' | 'Huglies Technologies';
  tier: string;
  creditsPer20s: number;
  summary: string;
}

export const HUGLIES_MODELS: AiModelOption[] = [
  {
    id: 'jarvis-1.1-flash',
    name: 'Jarvis 1.1 Flash',
    maker: 'Hipe',
    group: 'Hipe',
    tier: 'Ultra-Fast',
    creditsPer20s: 1,
    summary: 'Low-latency rapid UI synthesis and quick iterations by Hipe.'
  },
  {
    id: 'huglies-1.1-nano',
    name: 'Huglies AI 1.1 Nano',
    maker: 'Huglies Technologies',
    group: 'Huglies Technologies',
    tier: 'Compact',
    creditsPer20s: 2,
    summary: 'Lightweight, fast code scaffolding and concise Q&A by Huglies Technologies.'
  },
  {
    id: 'huglies-1.6-elite',
    name: 'Huglies AI 1.6 Elite',
    maker: 'Huglies Technologies',
    group: 'Huglies Technologies',
    tier: 'Balanced',
    creditsPer20s: 3,
    summary: 'Full-stack application builder with data schema and API key wiring by Huglies Technologies.'
  },
  {
    id: 'huglies-1.9-max',
    name: 'Huglies AI 1.9 Max',
    maker: 'Huglies Technologies',
    group: 'Huglies Technologies',
    tier: 'Flagship',
    creditsPer20s: 4,
    summary: 'Deep architectural reasoning, multi-file systems, and complex app generation by Huglies Technologies.'
  }
];

export function getModelOption(modelId: ModelId): AiModelOption {
  return HUGLIES_MODELS.find((m) => m.id === modelId) || HUGLIES_MODELS[2];
}

export function calculateRunCreditCost(modelId: ModelId, elapsedSec: number): number {
  const model = getModelOption(modelId);
  const intervals = Math.max(1, Math.ceil(Math.max(1, elapsedSec) / CREDIT_INTERVAL_SECONDS));
  return intervals * model.creditsPer20s;
}

export const MODE_DESCRIPTIONS: Record<
  WorkspaceMode,
  { label: string; summary: string; writesFiles: boolean }
> = {
  build: {
    label: 'Build Mode',
    summary: 'Generates live multi-file apps, provisions Real Data collections, and configures required API keys.',
    writesFiles: true
  },
  task: {
    label: 'Task Mode',
    summary: 'Breaks goals into tracked engineering tasks and executes queued tasks step-by-step.',
    writesFiles: true
  },
  chat: {
    label: 'Chat Mode',
    summary: 'Collaborative engineering discussion with full context of your code, data, and secrets.',
    writesFiles: false
  },
  ask: {
    label: 'Ask Mode',
    summary: 'Read-only Q&A, architecture inspection, and debugging without modifying files.',
    writesFiles: false
  },
  plan: {
    label: 'Plan Mode',
    summary: 'Creates structured technical specs, data models, and secret requirements before building.',
    writesFiles: false
  }
};

export interface ProjectFile {
  content: string;
  language: string;
}

export type ProjectFilesMap = Record<string, ProjectFile>;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  role: 'builder' | 'admin';
  workspaceHandle: string;
  defaultModel: ModelId;
  onboardingComplete: boolean;
  cloudBackupEnabled: boolean;
  lastBackupLabel: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  activeMode: WorkspaceMode;
  selectedModel: ModelId;
  entryFile: string;
  files: ProjectFilesMap;
  requiredSecrets: string[];
  planMarkdown: string;
  status: 'draft' | 'active' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectMessage {
  id: string;
  ownerId: string;
  projectId: string;
  role: 'user' | 'assistant';
  mode: WorkspaceMode;
  modelId: ModelId;
  modelAuthor: string;
  content: string;
  summary: string;
  createdAt?: unknown;
}

export interface ProjectTask {
  id: string;
  ownerId: string;
  projectId: string;
  title: string;
  details: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority: 'low' | 'medium' | 'high';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SecretCategory =
  | 'payments'
  | 'ai'
  | 'database'
  | 'email'
  | 'auth'
  | 'webhook'
  | 'custom';

export interface SecretEntry {
  id: string;
  ownerId: string;
  keyName: string;
  provider: string;
  category: SecretCategory;
  encryptedValue: string;
  maskedPreview: string;
  configuredByAi: boolean;
  hasValue: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppCollection {
  id: string;
  ownerId: string;
  projectId: string;
  name: string;
  description: string;
  fieldNames: string[];
  fieldTypes: Record<string, string>;
  configuredByAi: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppDataRow {
  id: string;
  ownerId: string;
  projectId: string;
  collectionId: string;
  payload: Record<string, unknown>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CloudBackupRecord {
  id: string;
  ownerId: string;
  label: string;
  projectCount: number;
  secretCount: number;
  collectionCount: number;
  checksum: string;
  snapshot: {
    settings: {
      displayName: string;
      workspaceHandle: string;
      defaultModel: ModelId;
      cloudBackupEnabled: boolean;
    };
    projectSummaries: Array<{
      id: string;
      name: string;
      description: string;
      entryFile: string;
      requiredSecrets: string[];
      filesCount: number;
    }>;
    secretKeys: Array<{
      keyName: string;
      provider: string;
      category: SecretCategory;
      hasValue: boolean;
    }>;
    projectsPayloadJson?: string;
  };
  createdAt?: unknown;
}

export interface AgentGeneratedCollection {
  name: string;
  description: string;
  fields: Array<{ name: string; type: string }>;
  seedRecords: Array<Record<string, unknown>>;
}

export interface AgentRequiredSecret {
  keyName: string;
  provider: string;
  category: SecretCategory;
  description: string;
}

export interface AgentSuggestedTask {
  title: string;
  details: string;
  priority: 'low' | 'medium' | 'high';
}

export interface AgentResponsePayload {
  mode: WorkspaceMode;
  modelId: ModelId;
  modelName: string;
  modelMaker: string;
  reply: string;
  summary: string;
  files?: Array<{ path: string; language: string; content: string }>;
  collections?: AgentGeneratedCollection[];
  requiredSecrets?: AgentRequiredSecret[];
  suggestedTasks?: AgentSuggestedTask[];
  planMarkdown?: string;
}

export const DAILY_CREDITS_LIMIT = 20;
export const REFERRAL_REQUIRED_SPEND = 20;
export const REFERRAL_REWARD_CREDITS = 15;

export interface CreditWallet {
  id: 'credits';
  ownerId: string;
  dailyLimit: number;
  dailyRemaining: number;
  bonusCredits: number;
  totalSpent: number;
  lastResetDay: string;
  referralCode: string;
  referredByCode: string;
  lastClaimedReferralId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralCodeLookup {
  code: string;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
}

export interface ReferralRecord {
  id: string;
  friendUid: string;
  friendName: string;
  referrerId: string;
  referralCode: string;
  friendCreditsSpent: number;
  requiredCredits: number;
  rewardAmount: number;
  status: 'pending' | 'qualified' | 'claimed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type UploadKind = 'image' | 'video' | 'zip' | 'file';

export interface UploadedAsset {
  id: string;
  ownerId: string;
  projectId: string;
  name: string;
  mimeType: string;
  kind: UploadKind;
  sizeBytes: number;
  url: string;
  createdAt: string;
}

export interface AgentAttachmentPayload {
  id: string;
  name: string;
  kind: UploadKind;
  mimeType: string;
  sizeBytes: number;
  url: string;
  textExcerpt?: string;
  zipManifest?: string[];
  inlineBase64?: string;
}
