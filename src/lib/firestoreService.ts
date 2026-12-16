import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  AppCollection,
  AppDataRow,
  CloudBackupRecord,
  CreditWallet,
  DAILY_CREDITS_LIMIT,
  ModelId,
  ProjectFilesMap,
  ProjectMessage,
  ProjectRecord,
  ProjectTask,
  REFERRAL_REQUIRED_SPEND,
  REFERRAL_REWARD_CREDITS,
  ReferralCodeLookup,
  ReferralRecord,
  SecretCategory,
  SecretEntry,
  UserProfile,
  WorkspaceMode,
} from '../types/huglies';
import { computeSnapshotChecksum, encryptSecretValue, maskSecretPreview } from './vaultCrypto';

export function makeSafeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${random}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export const STARTER_PROJECT_FILES: ProjectFilesMap = {
  'index.html': {
    language: 'html',
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Obsidian Launchpad</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <span class="brand">Obsidian Launchpad</span>
      <span class="sub">Built with Huglies AI Code v.73</span>
    </header>
    <section class="hero">
      <h1>Ship full-stack apps with real data.</h1>
      <p>Add an item below to test live Firestore persistence wired through Huglies Built App Runtime.</p>
      <form id="item-form" class="form-row">
        <input id="item-title" type="text" placeholder="Enter milestone or release note..." required />
        <button type="submit">Save to Real Data</button>
      </form>
      <ul id="items-list" class="items"></ul>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
  },
  'styles.css': {
    language: 'css',
    content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  background: #000000;
  color: #ffffff;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  min-height: 100vh;
  padding: 32px 24px;
}
.shell { max-width: 780px; margin: 0 auto; }
.topbar {
  display: flex; justify-content: space-between; align-items: center;
  padding-bottom: 24px; border-bottom: 1px solid #27272a; margin-bottom: 48px;
}
.brand { font-weight: 700; font-size: 16px; letter-spacing: -0.02em; }
.sub { color: #a1a1aa; font-size: 13px; }
h1 { font-size: 36px; line-height: 1.15; letter-spacing: -0.03em; margin-bottom: 12px; }
p { color: #a1a1aa; font-size: 15px; line-height: 1.6; margin-bottom: 28px; }
.form-row { display: flex; gap: 10px; margin-bottom: 24px; }
input {
  flex: 1; background: #09090b; border: 1px solid #27272a; color: #fff;
  padding: 12px 14px; border-radius: 8px; font-size: 14px; outline: none;
}
input:focus { border-color: #ffffff; }
button {
  background: #ffffff; color: #000000; border: none; padding: 12px 20px;
  border-radius: 8px; font-weight: 600; font-size: 14px; cursor: pointer;
}
button:hover { background: #e4e4e7; }
.items { list-style: none; display: grid; gap: 10px; }
.item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 14px 16px; background: #09090b; border: 1px solid #27272a; border-radius: 8px;
}
.del {
  background: transparent; color: #a1a1aa; border: 1px solid #27272a;
  padding: 6px 12px; font-size: 12px;
}
.del:hover { color: #ffffff; border-color: #ffffff; background: transparent; }`,
  },
  'app.js': {
    language: 'javascript',
    content: `const form = document.getElementById('item-form');
const input = document.getElementById('item-title');
const list = document.getElementById('items-list');

async function renderRows() {
  if (!window.huglies?.db) return;
  const rows = await window.huglies.db.list('launch_items');
  list.innerHTML = rows.length
    ? rows.map((r) => \`<li class="item"><span>\${String(r.title || 'Untitled').replace(/</g, '&lt;')}</span><button class="del" data-id="\${r.id}">Remove</button></li>\`).join('')
    : '<li class="item"><span style="color:#71717a">No records yet. Add one above to persist in Firestore.</span></li>';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = input.value.trim();
  if (!title || !window.huglies?.db) return;
  await window.huglies.db.add('launch_items', { title, created: new Date().toLocaleDateString() });
  input.value = '';
  await renderRows();
});

list.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-id]');
  if (!btn || !window.huglies?.db) return;
  await window.huglies.db.remove('launch_items', btn.getAttribute('data-id'));
  await renderRows();
});

renderRows();`,
  },
};

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createUserProfile(profile: Omit<UserProfile, 'createdAt' | 'updatedAt'>): Promise<void> {
  const path = `users/${profile.uid}`;
  try {
    await setDoc(doc(db, 'users', profile.uid), {
      uid: profile.uid,
      email: profile.email.slice(0, 256),
      displayName: profile.displayName.slice(0, 100),
      photoUrl: (profile.photoUrl || '').slice(0, 512),
      role: 'builder',
      workspaceHandle: profile.workspaceHandle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'builder',
      defaultModel: profile.defaultModel,
      onboardingComplete: profile.onboardingComplete,
      cloudBackupEnabled: profile.cloudBackupEnabled,
      lastBackupLabel: profile.lastBackupLabel.slice(0, 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUserSettings(
  uid: string,
  updates: Partial<Pick<UserProfile, 'displayName' | 'workspaceHandle' | 'defaultModel' | 'onboardingComplete'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = updates.displayName.slice(0, 100);
    if (updates.workspaceHandle !== undefined) {
      payload.workspaceHandle = updates.workspaceHandle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    }
    if (updates.defaultModel !== undefined) payload.defaultModel = updates.defaultModel;
    if (updates.onboardingComplete !== undefined) payload.onboardingComplete = updates.onboardingComplete;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserBackupMeta(
  uid: string,
  cloudBackupEnabled: boolean,
  lastBackupLabel: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      cloudBackupEnabled,
      lastBackupLabel: lastBackupLabel.slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listProjects(uid: string): Promise<ProjectRecord[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ProjectRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProject(
  uid: string,
  input: {
    name: string;
    description?: string;
    selectedModel?: ModelId;
    activeMode?: WorkspaceMode;
    files?: ProjectFilesMap;
    entryFile?: string;
    requiredSecrets?: string[];
    planMarkdown?: string;
  }
): Promise<ProjectRecord> {
  const projectId = makeSafeId('proj');
  const path = `users/${uid}/projects/${projectId}`;
  const docData: ProjectRecord = {
    id: projectId,
    ownerId: uid,
    name: (input.name || 'Untitled Project').slice(0, 120),
    description: (input.description || 'Built in Huglies AI Code v.73').slice(0, 500),
    activeMode: input.activeMode || 'build',
    selectedModel: input.selectedModel || 'huglies-1.6-elite',
    entryFile: (input.entryFile || 'index.html').slice(0, 128),
    files: input.files || STARTER_PROJECT_FILES,
    requiredSecrets: (input.requiredSecrets || []).slice(0, 20),
    planMarkdown: (input.planMarkdown || '').slice(0, 32000),
    status: 'active',
  };

  try {
    await setDoc(doc(db, 'users', uid, 'projects', projectId), {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docData;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectFilesAndState(
  uid: string,
  projectId: string,
  updates: {
    files?: ProjectFilesMap;
    entryFile?: string;
    requiredSecrets?: string[];
    planMarkdown?: string;
    activeMode?: WorkspaceMode;
    selectedModel?: ModelId;
  }
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.files !== undefined) payload.files = updates.files;
    if (updates.entryFile !== undefined) payload.entryFile = updates.entryFile.slice(0, 128);
    if (updates.requiredSecrets !== undefined) payload.requiredSecrets = updates.requiredSecrets.slice(0, 20);
    if (updates.planMarkdown !== undefined) payload.planMarkdown = updates.planMarkdown.slice(0, 32000);
    if (updates.activeMode !== undefined) payload.activeMode = updates.activeMode;
    if (updates.selectedModel !== undefined) payload.selectedModel = updates.selectedModel;
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameProject(
  uid: string,
  projectId: string,
  name: string,
  description: string
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), {
      name: name.slice(0, 120),
      description: description.slice(0, 500),
      status: 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProject(uid: string, projectId: string): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listProjectMessages(uid: string, projectId: string): Promise<ProjectMessage[]> {
  const path = `users/${uid}/projects/${projectId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects', projectId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ProjectMessage);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addProjectMessage(
  uid: string,
  projectId: string,
  msg: Omit<ProjectMessage, 'id' | 'ownerId' | 'projectId' | 'createdAt'>
): Promise<ProjectMessage> {
  const messageId = makeSafeId('msg');
  const path = `users/${uid}/projects/${projectId}/messages/${messageId}`;
  const item: ProjectMessage = {
    id: messageId,
    ownerId: uid,
    projectId,
    role: msg.role,
    mode: msg.mode,
    modelId: msg.modelId.slice(0, 64) as ModelId,
    modelAuthor: msg.modelAuthor.slice(0, 64),
    content: msg.content.slice(0, 64000) || ' ',
    summary: msg.summary.slice(0, 1000),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'projects', projectId, 'messages', messageId), {
      ...item,
      createdAt: serverTimestamp(),
    });
    return item;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listProjectTasks(uid: string, projectId: string): Promise<ProjectTask[]> {
  const path = `users/${uid}/projects/${projectId}/tasks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects', projectId, 'tasks'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ProjectTask);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProjectTask(
  uid: string,
  projectId: string,
  task: { title: string; details: string; priority: 'low' | 'medium' | 'high' }
): Promise<ProjectTask> {
  const taskId = makeSafeId('task');
  const path = `users/${uid}/projects/${projectId}/tasks/${taskId}`;
  const docData: ProjectTask = {
    id: taskId,
    ownerId: uid,
    projectId,
    title: task.title.slice(0, 200),
    details: task.details.slice(0, 2000),
    status: 'pending',
    priority: task.priority,
  };
  try {
    await setDoc(doc(db, 'users', uid, 'projects', projectId, 'tasks', taskId), {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docData;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectTaskStatus(
  uid: string,
  projectId: string,
  taskId: string,
  status: 'pending' | 'in_progress' | 'completed'
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}/tasks/${taskId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId, 'tasks', taskId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectTask(uid: string, projectId: string, taskId: string): Promise<void> {
  const path = `users/${uid}/projects/${projectId}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listSecrets(uid: string): Promise<SecretEntry[]> {
  const path = `users/${uid}/secrets`;
  try {
    const q = query(
      collection(db, 'users', uid, 'secrets'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as SecretEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertSecret(
  uid: string,
  input: {
    keyName: string;
    provider: string;
    category: SecretCategory;
    rawValue: string;
    configuredByAi?: boolean;
  }
): Promise<SecretEntry> {
  const normalizedKey = input.keyName.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 80);
  const secretId = `sec_${normalizedKey}`.slice(0, 120);
  const path = `users/${uid}/secrets/${secretId}`;
  const trimmed = input.rawValue.trim();
  const encryptedValue = trimmed ? await encryptSecretValue(uid, trimmed) : '';
  const maskedPreview = maskSecretPreview(trimmed);
  const hasValue = Boolean(trimmed);

  try {
    const existingSnap = await getDoc(doc(db, 'users', uid, 'secrets', secretId));
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as SecretEntry;
      // If AI is registering a required key and user already provided a real value, preserve user's key!
      if (!trimmed && existingData.hasValue) {
        return existingData;
      }
      await updateDoc(doc(db, 'users', uid, 'secrets', secretId), {
        provider: input.provider.slice(0, 64),
        category: input.category,
        encryptedValue,
        maskedPreview,
        hasValue,
        updatedAt: serverTimestamp(),
      });
      return {
        ...existingData,
        provider: input.provider.slice(0, 64),
        category: input.category,
        encryptedValue,
        maskedPreview,
        hasValue,
      };
    }

    const entry: SecretEntry = {
      id: secretId,
      ownerId: uid,
      keyName: normalizedKey,
      provider: input.provider.slice(0, 64),
      category: input.category,
      encryptedValue,
      maskedPreview,
      configuredByAi: Boolean(input.configuredByAi),
      hasValue,
    };

    await setDoc(doc(db, 'users', uid, 'secrets', secretId), {
      ...entry,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return entry;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSecret(uid: string, secretId: string): Promise<void> {
  const path = `users/${uid}/secrets/${secretId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'secrets', secretId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listAppCollections(uid: string, projectId: string): Promise<AppCollection[]> {
  const path = `users/${uid}/projects/${projectId}/appCollections`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects', projectId, 'appCollections'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AppCollection);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertAppCollection(
  uid: string,
  projectId: string,
  colInput: {
    name: string;
    description: string;
    fields: Array<{ name: string; type: string }>;
    configuredByAi: boolean;
  }
): Promise<AppCollection> {
  const safeName = colInput.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'items';
  const collectionId = `col_${safeName}`.slice(0, 120);
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}`;
  const fieldNames = colInput.fields.slice(0, 25).map((f) => f.name.slice(0, 60));
  const fieldTypes: Record<string, string> = {};
  for (const f of colInput.fields.slice(0, 25)) {
    fieldTypes[f.name.slice(0, 60)] = f.type.slice(0, 32);
  }

  try {
    const existingSnap = await getDoc(
      doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId)
    );
    if (existingSnap.exists()) {
      await updateDoc(
        doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId),
        {
          description: colInput.description.slice(0, 300),
          fieldNames,
          fieldTypes,
          updatedAt: serverTimestamp(),
        }
      );
      return {
        ...(existingSnap.data() as AppCollection),
        description: colInput.description.slice(0, 300),
        fieldNames,
        fieldTypes,
      };
    }

    const colDoc: AppCollection = {
      id: collectionId,
      ownerId: uid,
      projectId,
      name: safeName,
      description: colInput.description.slice(0, 300),
      fieldNames,
      fieldTypes,
      configuredByAi: colInput.configuredByAi,
    };
    await setDoc(
      doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId),
      {
        ...colDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    return colDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAppRecords(
  uid: string,
  projectId: string,
  collectionId: string
): Promise<AppDataRow[]> {
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}/records`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId, 'records'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AppDataRow);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addAppRecord(
  uid: string,
  projectId: string,
  collectionId: string,
  payload: Record<string, unknown>
): Promise<AppDataRow> {
  const recordId = makeSafeId('rec');
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}/records/${recordId}`;
  const cleanPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload).slice(0, 40)) {
    cleanPayload[k] = v;
  }
  const row: AppDataRow = {
    id: recordId,
    ownerId: uid,
    projectId,
    collectionId,
    payload: cleanPayload,
  };
  try {
    await setDoc(
      doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId, 'records', recordId),
      {
        ...row,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    return row;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAppRecord(
  uid: string,
  projectId: string,
  collectionId: string,
  recordId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}/records/${recordId}`;
  try {
    await updateDoc(
      doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId, 'records', recordId),
      {
        payload,
        updatedAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAppRecord(
  uid: string,
  projectId: string,
  collectionId: string,
  recordId: string
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}/records/${recordId}`;
  try {
    await deleteDoc(
      doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId, 'records', recordId)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAppCollection(
  uid: string,
  projectId: string,
  collectionId: string
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeClientRecordId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || makeSafeId('rec');
}

function sanitizeClientPayload(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [k, v] of Object.entries(raw).slice(0, 40)) {
    if (k === 'id' || v === undefined) continue;
    clean[String(k).slice(0, 60)] = v;
  }
  return clean;
}

export async function upsertAppRecordById(
  uid: string,
  projectId: string,
  collectionId: string,
  recordId: string,
  payload: Record<string, unknown>
): Promise<AppDataRow> {
  const safeId = sanitizeClientRecordId(recordId);
  const path = `users/${uid}/projects/${projectId}/appCollections/${collectionId}/records/${safeId}`;
  const cleanPayload = sanitizeClientPayload(payload);
  const ref = doc(db, 'users', uid, 'projects', projectId, 'appCollections', collectionId, 'records', safeId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        payload: cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: safeId,
        ownerId: uid,
        projectId,
        collectionId,
        payload: cleanPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id: safeId,
      ownerId: uid,
      projectId,
      collectionId,
      payload: cleanPayload,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

interface PublishedSyncOp {
  opId: string;
  slug: string;
  type: 'upsert' | 'delete';
  collectionName: string;
  collectionDescription?: string;
  fieldNames?: string[];
  recordId: string;
  payload?: Record<string, unknown>;
}

const inFlightSyncs = new Map<string, Promise<{ syncedCount: number; slugs: string[] }>>();

export async function syncPublishedDataToFirestore(
  uid: string,
  projectId: string
): Promise<{ syncedCount: number; slugs: string[] }> {
  const lockKey = `${uid}:${projectId}`;
  const existing = inFlightSyncs.get(lockKey);
  if (existing) {
    return existing;
  }
  const run = runSyncPublishedDataToFirestore(uid, projectId).finally(() => {
    inFlightSyncs.delete(lockKey);
  });
  inFlightSyncs.set(lockKey, run);
  return run;
}

async function runSyncPublishedDataToFirestore(
  uid: string,
  projectId: string
): Promise<{ syncedCount: number; slugs: string[] }> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken || !projectId) {
    return { syncedCount: 0, slugs: [] };
  }

  const res = await fetch(`/api/pub-data/sync/${encodeURIComponent(projectId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    return { syncedCount: 0, slugs: [] };
  }

  const data = (await res.json()) as {
    ops?: PublishedSyncOp[];
    slugs?: string[];
  };
  const ops = Array.isArray(data.ops) ? data.ops : [];
  const slugs = Array.isArray(data.slugs) ? data.slugs : [];
  if (ops.length === 0) {
    return { syncedCount: 0, slugs };
  }

  const existingCols = await listAppCollections(uid, projectId);
  const colByName = new Map<string, AppCollection>(existingCols.map((c) => [c.name, c]));
  const acked: Array<{ slug: string; opId: string }> = [];

  for (const op of ops) {
    const colName =
      op.collectionName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'items';
    let targetCol = colByName.get(colName);

    const payloadKeys = op.payload ? Object.keys(op.payload).filter((k) => k && k !== 'id') : [];
    const incomingFields = [...(op.fieldNames || []), ...payloadKeys]
      .map((f) => String(f).trim().slice(0, 60))
      .filter(Boolean);

    const existingFieldSet = new Set(targetCol?.fieldNames || []);
    const hasNewFields = incomingFields.some((f) => !existingFieldSet.has(f));

    if (!targetCol || hasNewFields) {
      const mergedFieldNames = Array.from(
        new Set([...(targetCol?.fieldNames || []), ...incomingFields])
      ).slice(0, 25);
      const finalFields = mergedFieldNames.length ? mergedFieldNames : ['title'];

      targetCol = await upsertAppCollection(uid, projectId, {
        name: colName,
        description:
          targetCol?.description ||
          op.collectionDescription ||
          'Synced from live published app.',
        fields: finalFields.map((name) => ({
          name,
          type:
            targetCol?.fieldTypes?.[name] ||
            (op.payload && op.payload[name] !== undefined ? typeof op.payload[name] : 'string'),
        })),
        configuredByAi: targetCol?.configuredByAi ?? false,
      });
      colByName.set(colName, targetCol);
    }

    if (op.type === 'delete') {
      await deleteAppRecord(uid, projectId, targetCol.id, sanitizeClientRecordId(op.recordId));
    } else {
      await upsertAppRecordById(
        uid,
        projectId,
        targetCol.id,
        op.recordId,
        op.payload || {}
      );
    }

    acked.push({ slug: op.slug, opId: op.opId });
  }

  if (acked.length > 0) {
    await fetch(`/api/pub-data/sync/${encodeURIComponent(projectId)}/ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ acked }),
    }).catch(() => {});
  }

  return { syncedCount: acked.length, slugs };
}

export async function pushFirestoreDataToPublished(
  uid: string,
  projectId: string,
  collectionsOverride?: AppCollection[]
): Promise<void> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken || !projectId) return;

  const cols = collectionsOverride ?? (await listAppCollections(uid, projectId));
  const seedData = await Promise.all(
    cols.map(async (col) => {
      const rows = await listAppRecords(uid, projectId, col.id);
      return {
        name: col.name,
        description: col.description,
        fieldNames: col.fieldNames,
        records: rows.map((r) => ({ id: r.id, payload: r.payload })),
      };
    })
  );

  await fetch(`/api/pub-data/push/${encodeURIComponent(projectId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ seedData }),
  }).catch(() => {});
}

export async function listCloudBackups(uid: string): Promise<CloudBackupRecord[]> {
  const path = `users/${uid}/backups`;
  try {
    const q = query(
      collection(db, 'users', uid, 'backups'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CloudBackupRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCloudBackup(
  uid: string,
  label: string,
  profile: UserProfile,
  projects: ProjectRecord[],
  secrets: SecretEntry[],
  collectionCount: number
): Promise<CloudBackupRecord> {
  const backupId = makeSafeId('bkp');
  const path = `users/${uid}/backups/${backupId}`;

  const projectSummaries = projects.slice(0, 20).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    entryFile: p.entryFile,
    requiredSecrets: p.requiredSecrets,
    filesCount: Object.keys(p.files || {}).length,
  }));

  const secretKeys = secrets.slice(0, 30).map((s) => ({
    keyName: s.keyName,
    provider: s.provider,
    category: s.category,
    hasValue: s.hasValue,
  }));

  const snapshotObj = {
    settings: {
      displayName: profile.displayName,
      workspaceHandle: profile.workspaceHandle,
      defaultModel: profile.defaultModel,
      cloudBackupEnabled: profile.cloudBackupEnabled,
    },
    projectSummaries,
    secretKeys,
  };

  const checksum = await computeSnapshotChecksum(JSON.stringify(snapshotObj));
  const record: CloudBackupRecord = {
    id: backupId,
    ownerId: uid,
    label: label.slice(0, 120),
    projectCount: projects.length,
    secretCount: secrets.length,
    collectionCount,
    checksum,
    snapshot: snapshotObj,
  };

  try {
    await setDoc(doc(db, 'users', uid, 'backups', backupId), {
      ...record,
      createdAt: serverTimestamp(),
    });
    const labelStamp = `Synced ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    await updateUserBackupMeta(uid, true, labelStamp);
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCloudBackup(uid: string, backupId: string): Promise<void> {
  const path = `users/${uid}/backups/${backupId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'backups', backupId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Daily Credits (20/day) & Referral Rewards (+15 per qualified friend) ────

export function getTodayUtcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

function buildReferralCode(uid: string): string {
  const prefix = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'HUGL';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return `HUG${prefix}${rand}`.slice(0, 12);
}

export async function getOrInitCreditWallet(
  uid: string,
  displayName: string,
  incomingRefCode?: string
): Promise<CreditWallet> {
  const walletRef = doc(db, 'users', uid, 'wallet', 'credits');
  const today = getTodayUtcDay();
  const cleanName = (displayName || 'Builder').trim().slice(0, 100) || 'Builder';
  const normIncomingCode = incomingRefCode ? normalizeReferralCode(incomingRefCode) : '';

  try {
    const snap = await getDoc(walletRef);
    if (snap.exists()) {
      let wallet = snap.data() as CreditWallet;
      // Automatic daily reset to 20 credits when calendar day rolls over
      if (wallet.lastResetDay < today) {
        await updateDoc(walletRef, {
          dailyRemaining: DAILY_CREDITS_LIMIT,
          lastResetDay: today,
          updatedAt: serverTimestamp(),
        });
        wallet = {
          ...wallet,
          dailyRemaining: DAILY_CREDITS_LIMIT,
          lastResetDay: today,
        };
      }
      return wallet;
    }

    // Reserve a unique referral code for this user first
    let myCode = buildReferralCode(uid);
    for (let attempt = 0; attempt < 3; attempt++) {
      const codeRef = doc(db, 'referralCodes', myCode);
      const existingCode = await getDoc(codeRef);
      if (!existingCode.exists()) {
        await setDoc(codeRef, {
          code: myCode,
          ownerId: uid,
          ownerName: cleanName,
          createdAt: serverTimestamp(),
        });
        break;
      }
      myCode = buildReferralCode(uid + attempt);
    }

    // Validate incoming friend referral code if provided
    let validReferredCode = '';
    let referrerId = '';
    if (normIncomingCode.length >= 6 && normIncomingCode !== myCode) {
      const refSnap = await getDoc(doc(db, 'referralCodes', normIncomingCode));
      if (refSnap.exists()) {
        const lookup = refSnap.data() as ReferralCodeLookup;
        if (lookup.ownerId && lookup.ownerId !== uid) {
          validReferredCode = lookup.code;
          referrerId = lookup.ownerId;
        }
      }
    }

    const newWallet: CreditWallet = {
      id: 'credits',
      ownerId: uid,
      dailyLimit: DAILY_CREDITS_LIMIT,
      dailyRemaining: DAILY_CREDITS_LIMIT,
      bonusCredits: 0,
      totalSpent: 0,
      lastResetDay: today,
      referralCode: myCode,
      referredByCode: validReferredCode,
      lastClaimedReferralId: '',
    };

    await setDoc(walletRef, {
      ...newWallet,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (validReferredCode && referrerId) {
      const refDocRef = doc(db, 'referrals', uid);
      const existingRef = await getDoc(refDocRef);
      if (!existingRef.exists()) {
        await setDoc(refDocRef, {
          id: uid,
          friendUid: uid,
          friendName: cleanName,
          referrerId,
          referralCode: validReferredCode,
          friendCreditsSpent: 0,
          requiredCredits: REFERRAL_REQUIRED_SPEND,
          rewardAmount: REFERRAL_REWARD_CREDITS,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    return newWallet;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/wallet/credits`);
  }
}

export async function applyReferralCodeToWallet(
  uid: string,
  displayName: string,
  rawCode: string
): Promise<{ ok: boolean; message: string; wallet?: CreditWallet }> {
  const code = normalizeReferralCode(rawCode);
  if (!/^[A-Z0-9]{6,16}$/.test(code)) {
    return { ok: false, message: 'Enter a valid 6–16 character alphanumeric referral code.' };
  }

  const walletRef = doc(db, 'users', uid, 'wallet', 'credits');
  const walletSnap = await getDoc(walletRef);
  if (!walletSnap.exists()) {
    return { ok: false, message: 'Credit wallet not initialized yet.' };
  }
  const wallet = walletSnap.data() as CreditWallet;
  if (wallet.referredByCode) {
    return { ok: false, message: `Referral code ${wallet.referredByCode} is already linked to your account.` };
  }
  if (wallet.totalSpent > 0) {
    return { ok: false, message: 'Referral codes must be applied before spending your first credit.' };
  }
  if (code === wallet.referralCode) {
    return { ok: false, message: 'You cannot refer your own account.' };
  }

  const lookupSnap = await getDoc(doc(db, 'referralCodes', code));
  if (!lookupSnap.exists()) {
    return { ok: false, message: 'Referral code not found. Double-check the code and try again.' };
  }
  const lookup = lookupSnap.data() as ReferralCodeLookup;
  if (lookup.ownerId === uid) {
    return { ok: false, message: 'You cannot refer your own account.' };
  }

  const refDocRef = doc(db, 'referrals', uid);
  const existingReferral = await getDoc(refDocRef);
  if (existingReferral.exists()) {
    return { ok: false, message: 'Your account already has a referral link recorded.' };
  }

  try {
    await updateDoc(walletRef, {
      referredByCode: code,
      updatedAt: serverTimestamp(),
    });
    await setDoc(refDocRef, {
      id: uid,
      friendUid: uid,
      friendName: (displayName || 'Builder').trim().slice(0, 100) || 'Builder',
      referrerId: lookup.ownerId,
      referralCode: code,
      friendCreditsSpent: 0,
      requiredCredits: REFERRAL_REQUIRED_SPEND,
      rewardAmount: REFERRAL_REWARD_CREDITS,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      ok: true,
      message: `Linked referral code ${code}. Use all 20 daily credits to unlock +15 credits for ${lookup.ownerName}!`,
      wallet: { ...wallet, referredByCode: code },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `referrals/${uid}`);
  }
}

export async function spendCreditAndAdvanceReferral(
  uid: string,
  displayName: string,
  creditCost: number = 1
): Promise<{ wallet: CreditWallet; creditsCharged: number }> {
  const wallet = await getOrInitCreditWallet(uid, displayName);
  const totalAvailable = wallet.dailyRemaining + wallet.bonusCredits;
  if (totalAvailable <= 0) {
    throw new Error(
      'You have 0 credits remaining today. Credits reset to 20 tomorrow, or refer a friend for +15 bonus credits.'
    );
  }

  const charge = Math.min(Math.max(1, Math.round(creditCost)), totalAvailable, 200);
  const dailyUsed = Math.min(wallet.dailyRemaining, charge);
  const bonusUsed = charge - dailyUsed;
  const nextDaily = wallet.dailyRemaining - dailyUsed;
  const nextBonus = wallet.bonusCredits - bonusUsed;
  const nextTotalSpent = wallet.totalSpent + charge;

  const walletRef = doc(db, 'users', uid, 'wallet', 'credits');
  const referralRef = doc(db, 'referrals', uid);

  try {
    const refSnap = await getDoc(referralRef);
    const batch = writeBatch(db);
    batch.update(walletRef, {
      dailyRemaining: nextDaily,
      bonusCredits: nextBonus,
      totalSpent: nextTotalSpent,
      updatedAt: serverTimestamp(),
    });

    if (refSnap.exists()) {
      const refData = refSnap.data() as ReferralRecord;
      if (refData.status === 'pending' && refData.friendCreditsSpent < REFERRAL_REQUIRED_SPEND) {
        const nextSpent = Math.min(REFERRAL_REQUIRED_SPEND, refData.friendCreditsSpent + charge);
        batch.update(referralRef, {
          friendCreditsSpent: nextSpent,
          status: nextSpent >= REFERRAL_REQUIRED_SPEND ? 'qualified' : 'pending',
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return {
      wallet: {
        ...wallet,
        dailyRemaining: nextDaily,
        bonusCredits: nextBonus,
        totalSpent: nextTotalSpent,
      },
      creditsCharged: charge,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/wallet/credits`);
  }
}

export async function listMyReferrals(uid: string): Promise<ReferralRecord[]> {
  const path = 'referrals';
  try {
    const q = query(collection(db, 'referrals'), where('referrerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ReferralRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function claimQualifiedReferrals(
  uid: string,
  currentWallet: CreditWallet
): Promise<{ wallet: CreditWallet; claimedCount: number; referrals: ReferralRecord[] }> {
  const referrals = await listMyReferrals(uid);
  const qualified = referrals.filter((r) => r.status === 'qualified');
  if (qualified.length === 0) {
    return { wallet: currentWallet, claimedCount: 0, referrals };
  }

  let runningWallet = { ...currentWallet };
  let claimedCount = 0;

  try {
    for (const item of qualified) {
      const batch = writeBatch(db);
      const refDoc = doc(db, 'referrals', item.friendUid);
      const walletRef = doc(db, 'users', uid, 'wallet', 'credits');
      const nextBonus = runningWallet.bonusCredits + REFERRAL_REWARD_CREDITS;

      batch.update(refDoc, {
        status: 'claimed',
        updatedAt: serverTimestamp(),
      });
      batch.update(walletRef, {
        bonusCredits: nextBonus,
        lastClaimedReferralId: item.friendUid,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      runningWallet = {
        ...runningWallet,
        bonusCredits: nextBonus,
        lastClaimedReferralId: item.friendUid,
      };
      item.status = 'claimed';
      claimedCount += 1;
    }

    return { wallet: runningWallet, claimedCount, referrals };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/wallet/credits`);
  }
}

export async function getMyReferralProgress(uid: string): Promise<ReferralRecord | null> {
  const path = `referrals/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'referrals', uid));
    return snap.exists() ? (snap.data() as ReferralRecord) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

