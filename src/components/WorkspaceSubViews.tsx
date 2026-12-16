import React, { useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  Eye,
  EyeOff,
  KeyRound,
  Database,
  Cloud,
  Download,
  FolderPlus,
  Check,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import JSZip from 'jszip';
import {
  AppCollection,
  AppDataRow,
  CloudBackupRecord,
  ModelId,
  ProjectFilesMap,
  ProjectRecord,
  SecretCategory,
  SecretEntry,
  UserProfile,
} from '../types/huglies';
import {
  addAppRecord,
  createCloudBackup,
  createProject,
  deleteAppCollection,
  deleteAppRecord,
  deleteCloudBackup,
  deleteProject,
  deleteSecret,
  listAppRecords,
  pushFirestoreDataToPublished,
  renameProject,
  syncPublishedDataToFirestore,
  updateUserSettings,
  upsertAppCollection,
  upsertSecret,
} from '../lib/firestoreService';
import { decryptSecretValue } from '../lib/vaultCrypto';
import { ModelSelector } from './ModelSelector';

/* ── 1. PROJECTS MANAGER VIEW ──────────────────────────────────────────────── */
interface ProjectsViewProps {
  uid: string;
  projects: ProjectRecord[];
  activeProjectId: string;
  defaultModel: ModelId;
  onSelectProject: (projectId: string) => void;
  onProjectsChanged: () => Promise<void>;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  uid,
  projects,
  activeProjectId,
  defaultModel,
  onSelectProject,
  onProjectsChanged,
}) => {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await createProject(uid, {
        name: newName.trim(),
        description: newDesc.trim() || 'Huglies AI Code v.73 application',
        selectedModel: defaultModel,
      });
      setNewName('');
      setNewDesc('');
      await onProjectsChanged();
      onSelectProject(created.id);
    } finally {
      setCreating(false);
    }
  };

  const handleExportZip = async (proj: ProjectRecord) => {
    const zip = new JSZip();
    for (const [filePath, fileObj] of Object.entries(proj.files || {})) {
      zip.file(filePath, fileObj.content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${proj.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'huglies-app'}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const createFromTemplate = async (tpl: {
    name: string;
    description: string;
    requiredSecrets: string[];
    files: ProjectFilesMap;
  }) => {
    setCreating(true);
    try {
      const created = await createProject(uid, {
        name: tpl.name,
        description: tpl.description,
        selectedModel: defaultModel,
        files: tpl.files,
        requiredSecrets: tpl.requiredSecrets,
      });
      await onProjectsChanged();
      onSelectProject(created.id);
    } finally {
      setCreating(false);
    }
  };

  const STARTER_TEMPLATES: Array<{
    name: string;
    description: string;
    tag: string;
    requiredSecrets: string[];
    files: ProjectFilesMap;
  }> = [
    {
      name: 'SaaS Waitlist & Stripe',
      description: 'Landing waitlist with Real Data signups and Stripe secret proxy test.',
      tag: 'Payments + DB',
      requiredSecrets: ['STRIPE_SECRET_KEY'],
      files: {
        'index.html': {
          language: 'html',
          content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Monochrome SaaS Launchpad</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="wrap">
    <header class="nav"><strong>MONOLITH</strong><span>v1.0 Production</span></header>
    <section class="hero">
      <h1>Early access for high-velocity teams.</h1>
      <p>Join the live waitlist persisted directly to Real Data, or verify your Stripe checkout key.</p>
      <form id="waitlist-form" class="row">
        <input id="email" type="email" placeholder="founder@company.com" required />
        <button type="submit">Join Waitlist</button>
      </form>
      <div class="row" style="margin-top:12px">
        <button id="stripe-check" type="button" class="ghost">Check Stripe Balance (Secrets Proxy)</button>
      </div>
      <pre id="status" class="status"></pre>
    </section>
    <section>
      <h2>Recent Signups</h2>
      <ul id="signups" class="list"></ul>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
        },
        'styles.css': {
          language: 'css',
          content: `*{box-sizing:border-box;margin:0;padding:0}body{background:#000;color:#fff;font-family:system-ui,sans-serif;padding:32px 24px}.wrap{max-width:740px;margin:0 auto}.nav{display:flex;justify-content:space-between;padding-bottom:20px;border-bottom:1px solid #27272a;margin-bottom:40px;font-size:13px;color:#a1a1aa}.nav strong{color:#fff}h1{font-size:36px;letter-spacing:-.03em;margin-bottom:12px}p{color:#a1a1aa;margin-bottom:24px;line-height:1.5}.row{display:flex;gap:10px}input{flex:1;padding:12px 14px;background:#09090b;border:1px solid #27272a;color:#fff;border-radius:8px;outline:none}input:focus{border-color:#fff}button{padding:12px 18px;background:#fff;color:#000;border:none;border-radius:8px;font-weight:600;cursor:pointer}button.ghost{background:#09090b;color:#fff;border:1px solid #27272a}.status{margin-top:14px;font-size:12px;color:#a1a1aa;white-space:pre-wrap}h2{font-size:14px;color:#a1a1aa;margin:32px 0 12px}.list{list-style:none;display:grid;gap:8px}.list li{padding:12px 14px;background:#09090b;border:1px solid #27272a;border-radius:8px;display:flex;justify-content:space-between;font-size:13px}`,
        },
        'app.js': {
          language: 'javascript',
          content: `const form = document.getElementById('waitlist-form');
const emailInput = document.getElementById('email');
const list = document.getElementById('signups');
const statusEl = document.getElementById('status');

async function loadSignups() {
  const rows = await window.huglies.db.list('waitlist_signups');
  list.innerHTML = rows.length
    ? rows.map(r => \`<li><span>\${String(r.email || '').replace(/</g,'&lt;')}</span><span style="color:#71717a">\${r.joined || ''}</span></li>\`).join('')
    : '<li style="color:#71717a">No signups yet. Submit an email above.</li>';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = emailInput.value.trim();
  if (!email) return;
  await window.huglies.db.add('waitlist_signups', { email, joined: new Date().toLocaleDateString() });
  emailInput.value = '';
  statusEl.textContent = 'Saved ' + email + ' to Real Data.';
  loadSignups();
});

document.getElementById('stripe-check').addEventListener('click', async () => {
  statusEl.textContent = 'Calling Stripe via Huglies Secrets Proxy...';
  try {
    const res = await window.huglies.secrets.call('STRIPE_SECRET_KEY', {
      url: 'https://api.stripe.com/v1/balance',
      method: 'GET'
    });
    statusEl.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    statusEl.textContent = err.message;
  }
});

loadSignups();`,
        },
      },
    },
    {
      name: 'Client CRM Console',
      description: 'Searchable client directory with status filters & Real Data CRUD.',
      tag: 'Real Data CRUD',
      requiredSecrets: [],
      files: {
        'index.html': {
          language: 'html',
          content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Client CRM Console</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <div class="head">
      <h1>Client CRM</h1>
      <input id="search" type="search" placeholder="Search clients..." />
    </div>
    <form id="crm-form" class="grid">
      <input id="cname" placeholder="Client name" required />
      <input id="ccompany" placeholder="Company" required />
      <select id="cstage"><option value="Lead">Lead</option><option value="Active">Active</option><option value="Closed">Closed</option></select>
      <button type="submit">Add Client</button>
    </form>
    <div id="rows" class="cards"></div>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
        },
        'styles.css': {
          language: 'css',
          content: `*{box-sizing:border-box;margin:0;padding:0}body{background:#000;color:#fff;font-family:system-ui,sans-serif;padding:28px}.shell{max-width:860px;margin:0 auto}.head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}.grid{display:grid;grid-template-columns:1fr 1fr 140px auto;gap:10px;margin-bottom:24px}input,select{padding:10px 12px;background:#09090b;border:1px solid #27272a;color:#fff;border-radius:8px}button{padding:10px 16px;background:#fff;color:#000;border:none;border-radius:8px;font-weight:600;cursor:pointer}.cards{display:grid;gap:10px}.card{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;background:#09090b;border:1px solid #27272a;border-radius:8px}.meta{color:#a1a1aa;font-size:12px;margin-top:4px}.rm{background:transparent;color:#a1a1aa;border:1px solid #27272a;padding:6px 10px;font-size:12px}`,
        },
        'app.js': {
          language: 'javascript',
          content: `let allClients = [];
const rowsEl = document.getElementById('rows');
const searchEl = document.getElementById('search');

function render() {
  const q = searchEl.value.toLowerCase();
  const filtered = allClients.filter(c => (c.name + ' ' + c.company).toLowerCase().includes(q));
  rowsEl.innerHTML = filtered.length
    ? filtered.map(c => \`<div class="card"><div><strong>\${String(c.name).replace(/</g,'&lt;')}</strong><div class="meta">\${String(c.company).replace(/</g,'&lt;')} · \${String(c.stage)}</div></div><button class="rm" data-id="\${c.id}">Remove</button></div>\`).join('')
    : '<div class="card" style="color:#71717a">No clients match. Add your first client above.</div>';
}

async function refresh() {
  allClients = await window.huglies.db.list('crm_clients');
  render();
}

document.getElementById('crm-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await window.huglies.db.add('crm_clients', {
    name: document.getElementById('cname').value.trim(),
    company: document.getElementById('ccompany').value.trim(),
    stage: document.getElementById('cstage').value
  });
  e.target.reset();
  refresh();
});

searchEl.addEventListener('input', render);
rowsEl.addEventListener('click', async (e) => {
  const id = e.target.getAttribute('data-id');
  if (id) { await window.huglies.db.remove('crm_clients', id); refresh(); }
});
refresh();`,
        },
      },
    },
  ];

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      <div className="border-b border-zinc-900 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Projects</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Create, switch, export, or manage your Huglies AI Code v.73 applications.
          </p>
        </div>
        <span className="font-mono text-xs text-zinc-500 tabular-nums">
          {projects.length} total projects
        </span>
      </div>

      {/* Production Starter Templates */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {STARTER_TEMPLATES.map((tpl) => (
          <div
            key={tpl.name}
            className="border border-zinc-800 bg-zinc-950 rounded-xl p-4 flex items-center justify-between gap-4"
          >
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-white shrink-0" />
                <h3 className="text-sm font-semibold text-white">{tpl.name}</h3>
                <span className="font-mono text-[10px] text-zinc-400">{tpl.tag}</span>
              </div>
              <p className="text-xs text-zinc-400 mt-1">{tpl.description}</p>
            </div>
            <button
              type="button"
              disabled={creating}
              onClick={() => createFromTemplate(tpl)}
              className="px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 whitespace-nowrap cursor-pointer"
            >
              Use Template
            </button>
          </div>
        ))}
      </div>

      <form
        onSubmit={handleCreate}
        className="border border-zinc-800 bg-zinc-950 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs text-zinc-400 mb-1.5">Project Name</label>
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Stripe Customer Portal"
            className="w-full px-3.5 py-2 text-sm bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          />
        </div>
        <div className="md:col-span-6">
          <label className="block text-xs text-zinc-400 mb-1.5">Description</label>
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Brief scope or data requirements..."
            className="w-full px-3.5 py-2 text-sm bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={creating}
            className="w-full py-2 px-4 bg-white text-black text-xs font-semibold rounded-lg hover:bg-zinc-200 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>{creating ? 'Creating...' : 'New Project'}</span>
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {projects.map((proj) => {
          const isCurrent = proj.id === activeProjectId;
          const fileCount = Object.keys(proj.files || {}).length;
          return (
            <div
              key={proj.id}
              className={`border rounded-xl p-5 flex flex-col justify-between bg-zinc-950 transition-colors ${
                isCurrent ? 'border-white' : 'border-zinc-800 hover:border-zinc-700'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  {editingId === proj.id ? (
                    <div className="flex items-center gap-2 w-full">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="flex-1 px-2.5 py-1 text-sm bg-black border border-zinc-700 rounded text-white outline-none"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (editName.trim()) {
                            await renameProject(uid, proj.id, editName.trim(), proj.description);
                            await onProjectsChanged();
                          }
                          setEditingId(null);
                        }}
                        className="p-1.5 bg-white text-black rounded cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <h3
                      onDoubleClick={() => {
                        setEditingId(proj.id);
                        setEditName(proj.name);
                      }}
                      className="text-base font-semibold text-white truncate"
                    >
                      {proj.name}
                    </h3>
                  )}
                  {isCurrent && (
                    <span className="text-[11px] font-mono text-white shrink-0">Active</span>
                  )}
                </div>
                <p className="text-xs text-zinc-400 line-clamp-2 mb-4">{proj.description}</p>
                <div className="flex items-center gap-2 text-xs text-zinc-500 font-mono tabular-nums">
                  <span>{fileCount} files</span>
                  <span>·</span>
                  <span>{proj.activeMode} mode</span>
                  {proj.requiredSecrets?.length > 0 && (
                    <>
                      <span>·</span>
                      <span>{proj.requiredSecrets.length} secrets</span>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-zinc-900 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectProject(proj.id)}
                  className="px-3 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  Open Studio
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExportZip(proj)}
                    title="Download ZIP"
                    className="p-1.5 text-zinc-400 hover:text-white border border-zinc-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteProject(uid, proj.id);
                        await onProjectsChanged();
                      }}
                      title="Delete Project"
                      className="p-1.5 text-zinc-400 hover:text-red-400 border border-zinc-800 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ── 2. REAL APP DATA VIEW ─────────────────────────────────────────────────── */
interface RealDataViewProps {
  uid: string;
  project: ProjectRecord;
  collections: AppCollection[];
  onRefreshCollections: () => Promise<void>;
}

export const RealDataView: React.FC<RealDataViewProps> = ({
  uid,
  project,
  collections,
  onRefreshCollections,
}) => {
  const [selectedColId, setSelectedColId] = useState<string>(collections[0]?.id || '');
  const [rows, setRows] = useState<AppDataRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);

  const [newColName, setNewColName] = useState('');
  const [newColFields, setNewColFields] = useState('name, email, status');
  const [rowDraft, setRowDraft] = useState<Record<string, string>>({});
  const [syncingLive, setSyncingLive] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');

  useEffect(() => {
    if (!selectedColId && collections.length > 0) {
      setSelectedColId(collections[0].id);
    } else if (selectedColId && !collections.some((c) => c.id === selectedColId)) {
      setSelectedColId(collections[0]?.id || '');
    }
  }, [collections, selectedColId]);

  const activeCol = collections.find((c) => c.id === selectedColId) || null;

  const loadRows = async (colId: string) => {
    if (!colId) {
      setRows([]);
      return;
    }
    setLoadingRows(true);
    try {
      const fetched = await listAppRecords(uid, project.id, colId);
      setRows(fetched);
    } finally {
      setLoadingRows(false);
    }
  };

  const syncAndRefresh = async (colOverride?: string) => {
    setSyncingLive(true);
    try {
      const syncRes = await syncPublishedDataToFirestore(uid, project.id);
      if (syncRes.syncedCount > 0) {
        setSyncStatus(
          `Synced ${syncRes.syncedCount} live update${syncRes.syncedCount === 1 ? '' : 's'} from /p/${syncRes.slugs.join(', /p/')}`
        );
        await onRefreshCollections();
      } else if (syncRes.slugs.length > 0) {
        setSyncStatus(`Live sync active for /p/${syncRes.slugs.join(', /p/')}`);
      } else {
        setSyncStatus('');
      }
      const targetCol = colOverride ?? selectedColId;
      if (targetCol) {
        await loadRows(targetCol);
      }
    } finally {
      setSyncingLive(false);
    }
  };

  useEffect(() => {
    syncAndRefresh();
    const onFocus = () => {
      syncAndRefresh();
    };
    const interval = setInterval(() => {
      syncAndRefresh();
    }, 15000);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [project.id]);

  useEffect(() => {
    loadRows(selectedColId);
  }, [selectedColId, project.id]);

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    const fields = newColFields
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, type: 'string' }));
    const created = await upsertAppCollection(uid, project.id, {
      name: newColName.trim(),
      description: 'User-defined Real Data collection',
      fields: fields.length ? fields : [{ name: 'title', type: 'string' }],
      configuredByAi: false,
    });
    setNewColName('');
    await onRefreshCollections();
    await pushFirestoreDataToPublished(uid, project.id);
    setSelectedColId(created.id);
  };

  const handleAddRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCol) return;
    const payload: Record<string, unknown> = {};
    for (const f of activeCol.fieldNames) {
      payload[f] = rowDraft[f] ?? '';
    }
    await addAppRecord(uid, project.id, activeCol.id, payload);
    setRowDraft({});
    await loadRows(activeCol.id);
    await pushFirestoreDataToPublished(uid, project.id, collections);
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      <div className="border-b border-zinc-900 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Real App Data</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Live Firestore collections for <span className="text-white">{project.name}</span>. Both
            the AI builder, studio preview, and published apps sync directly here via{' '}
            <code className="font-mono text-xs text-zinc-300">window.huglies.db</code>.
          </p>
          {syncStatus && (
            <p className="font-mono text-[11px] text-zinc-400 mt-2">{syncStatus}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => syncAndRefresh(selectedColId)}
          disabled={syncingLive}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-zinc-800 hover:border-zinc-600 rounded-lg text-zinc-300 hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncingLive ? 'animate-spin' : ''}`} />
          <span>{syncingLive ? 'Syncing...' : 'Sync & Refresh'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Collections Sidebar */}
        <div className="lg:col-span-4 space-y-5">
          <div className="border border-zinc-800 bg-zinc-950 rounded-xl p-4">
            <h2 className="text-xs font-semibold text-zinc-400 mb-3">Collections</h2>
            {collections.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4">
                No collections yet. Ask Build Mode to generate an app with persistence or add one
                below.
              </p>
            ) : (
              <div className="space-y-1.5">
                {collections.map((col) => (
                  <div
                    key={col.id}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-lg cursor-pointer transition-colors ${
                      col.id === selectedColId
                        ? 'bg-white text-black'
                        : 'text-zinc-300 hover:bg-zinc-900'
                    }`}
                    onClick={() => setSelectedColId(col.id)}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium truncate">
                        <Database className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate font-mono">{col.name}</span>
                      </div>
                      <span
                        className={`text-[11px] block mt-0.5 ${
                          col.id === selectedColId ? 'text-zinc-700' : 'text-zinc-500'
                        }`}
                      >
                        {col.fieldNames.length} fields ·{' '}
                        {col.configuredByAi ? 'AI Provisioned' : 'Manual'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await deleteAppCollection(uid, project.id, col.id);
                        await onRefreshCollections();
                      }}
                      className={`p-1 rounded ${
                        col.id === selectedColId
                          ? 'text-zinc-700 hover:text-black'
                          : 'text-zinc-500 hover:text-red-400'
                      }`}
                      title="Delete collection"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateCollection}
            className="border border-zinc-800 bg-zinc-950 rounded-xl p-4 space-y-3"
          >
            <h3 className="text-xs font-semibold text-zinc-300">Create Collection</h3>
            <input
              type="text"
              required
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="collection_name"
              className="w-full px-3 py-2 text-xs font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
            />
            <input
              type="text"
              value={newColFields}
              onChange={(e) => setNewColFields(e.target.value)}
              placeholder="Comma-separated fields"
              className="w-full px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
            />
            <button
              type="submit"
              className="w-full py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              Add Collection
            </button>
          </form>
        </div>

        {/* Records Table */}
        <div className="lg:col-span-8 space-y-5">
          {activeCol ? (
            <>
              <form
                onSubmit={handleAddRow}
                className="border border-zinc-800 bg-zinc-950 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white font-mono">{activeCol.name}</h3>
                  <span className="text-xs text-zinc-500">{activeCol.description}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeCol.fieldNames.map((field) => (
                    <input
                      key={field}
                      type="text"
                      value={rowDraft[field] || ''}
                      onChange={(e) =>
                        setRowDraft((prev) => ({ ...prev, [field]: e.target.value }))
                      }
                      placeholder={field}
                      className="px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Insert Record</span>
                </button>
              </form>

              <div className="border border-zinc-800 bg-zinc-950 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-black border-b border-zinc-800 text-zinc-400 font-mono">
                      <tr>
                        {activeCol.fieldNames.map((f) => (
                          <th key={f} className="px-4 py-3 font-medium">
                            {f}
                          </th>
                        ))}
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900">
                      {loadingRows ? (
                        <tr>
                          <td
                            colSpan={activeCol.fieldNames.length + 1}
                            className="px-4 py-8 text-center text-zinc-500"
                          >
                            Loading records...
                          </td>
                        </tr>
                      ) : rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={activeCol.fieldNames.length + 1}
                            className="px-4 py-8 text-center text-zinc-500"
                          >
                            No records yet in {activeCol.name}. Insert one above or interact with
                            your live preview.
                          </td>
                        </tr>
                      ) : (
                        rows.map((r) => (
                          <tr key={r.id} className="hover:bg-black/60">
                            {activeCol.fieldNames.map((f) => (
                              <td key={f} className="px-4 py-3 text-zinc-200 max-w-[220px] truncate">
                                {String(r.payload?.[f] ?? '')}
                              </td>
                            ))}
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteAppRecord(uid, project.id, activeCol.id, r.id);
                                  await loadRows(activeCol.id);
                                  await pushFirestoreDataToPublished(uid, project.id, collections);
                                }}
                                className="text-zinc-500 hover:text-red-400 p-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="border border-zinc-800 bg-zinc-950 rounded-xl p-12 text-center text-sm text-zinc-500">
              Select or create a Real Data collection to inspect records.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ── 3. SECRETS STORAGE VAULT VIEW ─────────────────────────────────────────── */
interface SecretsVaultViewProps {
  uid: string;
  secrets: SecretEntry[];
  onSecretsChanged: () => Promise<void>;
}

const SECRET_PRESETS: Array<{
  keyName: string;
  provider: string;
  category: SecretCategory;
}> = [
  { keyName: 'STRIPE_SECRET_KEY', provider: 'Stripe', category: 'payments' },
  { keyName: 'STRIPE_PUBLISHABLE_KEY', provider: 'Stripe', category: 'payments' },
  { keyName: 'RESEND_API_KEY', provider: 'Resend', category: 'email' },
  { keyName: 'OPENAI_API_KEY', provider: 'OpenAI', category: 'ai' },
  { keyName: 'SUPABASE_SERVICE_ROLE_KEY', provider: 'Supabase', category: 'database' },
];

export const SecretsVaultView: React.FC<SecretsVaultViewProps> = ({
  uid,
  secrets,
  onSecretsChanged,
}) => {
  const [keyName, setKeyName] = useState('');
  const [provider, setProvider] = useState('Stripe');
  const [category, setCategory] = useState<SecretCategory>('payments');
  const [rawValue, setRawValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim() || !rawValue.trim()) return;
    setSaving(true);
    try {
      await upsertSecret(uid, {
        keyName: keyName.trim(),
        provider: provider.trim() || 'Custom',
        category,
        rawValue: rawValue.trim(),
        configuredByAi: false,
      });
      setKeyName('');
      setRawValue('');
      await onSecretsChanged();
    } finally {
      setSaving(false);
    }
  };

  const toggleReveal = async (sec: SecretEntry) => {
    if (revealedMap[sec.id]) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[sec.id];
        return next;
      });
      return;
    }
    const plain = await decryptSecretValue(uid, sec.encryptedValue);
    setRevealedMap((prev) => ({ ...prev, [sec.id]: plain || '(Empty)' }));
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      <div className="border-b border-zinc-900 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Secrets Storage</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Store Stripe keys, API keys, and webhook tokens encrypted with AES-256-GCM. Built apps
            invoke them safely through our server-side Secret Proxy.
          </p>
        </div>
        <span className="font-mono text-xs text-zinc-500 tabular-nums">
          {secrets.filter((s) => s.hasValue).length} active / {secrets.length} registered
        </span>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap gap-2">
        {SECRET_PRESETS.map((preset) => (
          <button
            key={preset.keyName}
            type="button"
            onClick={() => {
              setKeyName(preset.keyName);
              setProvider(preset.provider);
              setCategory(preset.category);
            }}
            className="px-3 py-1.5 text-xs font-mono border border-zinc-800 hover:border-white bg-zinc-950 text-zinc-300 hover:text-white rounded-lg transition-colors cursor-pointer"
          >
            + {preset.keyName}
          </button>
        ))}
      </div>

      {/* Add / Update Secret Form */}
      <form
        onSubmit={handleSave}
        className="border border-zinc-800 bg-zinc-950 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-3">
          <label className="block text-xs text-zinc-400 mb-1.5">Key Name</label>
          <input
            type="text"
            required
            value={keyName}
            onChange={(e) => setKeyName(e.target.value.toUpperCase())}
            placeholder="STRIPE_SECRET_KEY"
            className="w-full px-3 py-2 text-xs font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs text-zinc-400 mb-1.5">Provider</label>
          <input
            type="text"
            required
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            placeholder="Stripe"
            className="w-full px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs text-zinc-400 mb-1.5">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as SecretCategory)}
            className="w-full px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          >
            <option value="payments">Payments</option>
            <option value="ai">AI</option>
            <option value="database">Database</option>
            <option value="email">Email</option>
            <option value="auth">Auth</option>
            <option value="webhook">Webhook</option>
            <option value="custom">Custom</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs text-zinc-400 mb-1.5">Secret Value</label>
          <input
            type="password"
            required
            value={rawValue}
            onChange={(e) => setRawValue(e.target.value)}
            placeholder="sk_live_... or api key"
            className="w-full px-3 py-2 text-xs font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2 px-4 bg-white text-black text-xs font-semibold rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            {saving ? 'Encrypting...' : 'Save Secret'}
          </button>
        </div>
      </form>

      {/* Secrets List */}
      <div className="border border-zinc-800 bg-zinc-950 rounded-xl divide-y divide-zinc-900">
        {secrets.length === 0 ? (
          <div className="p-12 text-center text-sm text-zinc-500">
            Your Secrets Vault is empty. Add a Stripe or API key above, or let Build Mode register
            required secrets automatically.
          </div>
        ) : (
          secrets.map((sec) => (
            <div
              key={sec.id}
              className="p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-black/50"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <KeyRound className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-white">
                      {sec.keyName}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {sec.provider} · {sec.category}
                      {sec.configuredByAi ? ' · Registered by AI' : ''}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-zinc-400 mt-0.5 truncate max-w-md">
                    {revealedMap[sec.id]
                      ? revealedMap[sec.id]
                      : sec.hasValue
                        ? sec.maskedPreview
                        : 'Pending key value — enter above to activate'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!sec.hasValue && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyName(sec.keyName);
                      setProvider(sec.provider);
                      setCategory(sec.category);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                  >
                    Set Value
                  </button>
                )}
                {sec.hasValue && (
                  <button
                    type="button"
                    onClick={() => toggleReveal(sec)}
                    className="p-2 text-zinc-400 hover:text-white border border-zinc-800 rounded-lg cursor-pointer"
                    title={revealedMap[sec.id] ? 'Hide value' : 'Reveal value'}
                  >
                    {revealedMap[sec.id] ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await deleteSecret(uid, sec.id);
                    await onSecretsChanged();
                  }}
                  className="p-2 text-zinc-400 hover:text-red-400 border border-zinc-800 rounded-lg cursor-pointer"
                  title="Delete secret"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

/* ── 4. CLOUD BACKUP & ACCOUNT SETTINGS VIEW ───────────────────────────────── */
interface CloudBackupViewProps {
  uid: string;
  profile: UserProfile;
  projects: ProjectRecord[];
  secrets: SecretEntry[];
  collectionsCount: number;
  backups: CloudBackupRecord[];
  onRefreshAll: () => Promise<void>;
}

export const CloudBackupView: React.FC<CloudBackupViewProps> = ({
  uid,
  profile,
  projects,
  secrets,
  collectionsCount,
  backups,
  onRefreshAll,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [workspaceHandle, setWorkspaceHandle] = useState(profile.workspaceHandle);
  const [defaultModel, setDefaultModel] = useState<ModelId>(profile.defaultModel);
  const [backupLabel, setBackupLabel] = useState(
    `Backup ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setStatusMsg('');
    try {
      await updateUserSettings(uid, {
        displayName: displayName.trim() || profile.displayName,
        workspaceHandle: workspaceHandle.trim() || profile.workspaceHandle,
        defaultModel,
      });
      await onRefreshAll();
      setStatusMsg('Account settings saved and synced to cloud.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBackup(true);
    setStatusMsg('');
    try {
      await createCloudBackup(
        uid,
        backupLabel.trim() || 'Manual Cloud Snapshot',
        profile,
        projects,
        secrets,
        collectionsCount
      );
      setBackupLabel(
        `Backup ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      );
      await onRefreshAll();
      setStatusMsg('Encrypted cloud backup snapshot created.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreSettingsFromBackup = async (bkp: CloudBackupRecord) => {
    const s = bkp.snapshot?.settings;
    if (!s) return;
    await updateUserSettings(uid, {
      displayName: s.displayName,
      workspaceHandle: s.workspaceHandle,
      defaultModel: s.defaultModel,
    });
    setDisplayName(s.displayName);
    setWorkspaceHandle(s.workspaceHandle);
    setDefaultModel(s.defaultModel);
    await onRefreshAll();
    setStatusMsg(`Restored user settings from "${bkp.label}".`);
  };

  const handleDownloadJsonExport = () => {
    const bundle = {
      exportedAt: new Date().toISOString(),
      product: 'Huglies AI Code v.73',
      profile: {
        displayName: profile.displayName,
        workspaceHandle: profile.workspaceHandle,
        defaultModel: profile.defaultModel,
        email: profile.email,
      },
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        files: p.files,
        requiredSecrets: p.requiredSecrets,
        planMarkdown: p.planMarkdown,
      })),
      secretsIndex: secrets.map((s) => ({
        keyName: s.keyName,
        provider: s.provider,
        category: s.category,
        encryptedValue: s.encryptedValue,
      })),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `huglies-cloud-backup-${profile.workspaceHandle}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      <div className="border-b border-zinc-900 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Secure Cloud Backup &amp; Settings
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            All user data, settings, projects, and encrypted secrets metadata are backed up in your
            private Firestore vault.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadJsonExport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold border border-zinc-700 hover:border-white text-white rounded-lg transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Full JSON Backup</span>
        </button>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-xl border border-zinc-700 bg-zinc-950 text-xs text-white">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Account & Default Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="lg:col-span-5 border border-zinc-800 bg-zinc-950 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-white">Account &amp; Workspace Settings</h2>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Email</label>
            <input
              type="text"
              disabled
              value={profile.email}
              className="w-full px-3 py-2 text-xs bg-black border border-zinc-900 rounded-lg text-zinc-500"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Display Name</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Workspace Handle</label>
            <input
              type="text"
              required
              value={workspaceHandle}
              onChange={(e) => setWorkspaceHandle(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Default AI Model</label>
            <ModelSelector value={defaultModel} onChange={setDefaultModel} />
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="w-full py-2.5 px-4 bg-white text-black text-xs font-semibold rounded-lg hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            {savingSettings ? 'Syncing...' : 'Save Settings to Cloud'}
          </button>

          {/* OAuth Domain & Huglies Technologies Branding Guide */}
          <div className="pt-4 mt-4 border-t border-zinc-900 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <ShieldCheck className="w-4 h-4 text-zinc-300" />
              <span>Google Sign-In Branding (&ldquo;Huglies Technologies&rdquo;)</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              The external Google popup displays your Google Cloud OAuth Consent Screen app name
              and Firebase auth domain (currently{' '}
              <code className="font-mono text-zinc-300">radiant-pilot-jc70r.firebaseapp.com</code>
              ). To make Google&apos;s prompt read{' '}
              <strong className="text-white">Continue to Huglies Technologies</strong>, set the App
              Name to <code className="font-mono text-zinc-300">Huglies Technologies</code> in
              Google Auth Platform &rarr; Branding and attach a custom domain in Firebase Hosting.
            </p>
          </div>
        </form>

        {/* Cloud Backup Snapshots */}
        <div className="lg:col-span-7 space-y-5">
          <form
            onSubmit={handleCreateBackup}
            className="border border-zinc-800 bg-zinc-950 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Create Cloud Snapshot</h2>
              <span className="text-xs text-zinc-500 font-mono">{profile.lastBackupLabel}</span>
            </div>
            <div className="flex flex-wrap gap-3">
              <input
                type="text"
                required
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder="Snapshot label"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-black border border-zinc-800 focus:border-white rounded-lg text-white outline-none"
              />
              <button
                type="submit"
                disabled={creatingBackup}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white text-black text-xs font-semibold rounded-lg hover:bg-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>{creatingBackup ? 'Backing Up...' : 'Snapshot Now'}</span>
              </button>
            </div>
          </form>

          <div className="border border-zinc-800 bg-zinc-950 rounded-xl divide-y divide-zinc-900">
            {backups.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                No cloud snapshots saved yet. Create your first verifiable snapshot above.
              </div>
            ) : (
              backups.map((bkp) => (
                <div
                  key={bkp.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-sm font-medium text-white">{bkp.label}</p>
                    <p className="text-xs text-zinc-500 font-mono tabular-nums mt-0.5">
                      {bkp.projectCount} projects · {bkp.secretCount} secrets · {bkp.collectionCount}{' '}
                      collections · SHA {bkp.checksum.slice(0, 10)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRestoreSettingsFromBackup(bkp)}
                      className="px-3 py-1.5 text-xs border border-zinc-700 hover:border-white text-white rounded-lg transition-colors cursor-pointer"
                    >
                      Restore Settings
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteCloudBackup(uid, bkp.id);
                        await onRefreshAll();
                      }}
                      className="p-1.5 text-zinc-400 hover:text-red-400 border border-zinc-800 rounded-lg cursor-pointer"
                      title="Delete snapshot"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
