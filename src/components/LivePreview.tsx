import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Monitor,
  Smartphone,
  Tablet,
  RefreshCw,
  ExternalLink,
  Terminal,
  Sparkles,
  Trash2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AppCollection, ProjectFilesMap, SecretEntry } from '../types/huglies';
import {
  addAppRecord,
  deleteAppRecord,
  listAppRecords,
  updateAppRecord,
  upsertAppCollection,
} from '../lib/firestoreService';
import { decryptSecretValue } from '../lib/vaultCrypto';

interface LivePreviewProps {
  uid: string;
  projectId: string;
  files: ProjectFilesMap;
  entryFile: string;
  collections: AppCollection[];
  secrets: SecretEntry[];
  onDataMutated: () => void;
  onFixRuntimeError?: (errorSummary: string) => void;
}

type ViewportWidth = 'desktop' | 'tablet' | 'mobile';

interface ConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'runtime';
  message: string;
  time: string;
}

const BRIDGE_SCRIPT = `
<script>
(function() {
  const pending = new Map();
  let reqCounter = 0;

  function emitLog(level, args) {
    try {
      const text = Array.prototype.slice.call(args).map(function(a) {
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
      }).join(' ');
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          __hugliesConsoleEvent: true,
          level: level,
          message: text.slice(0, 1200)
        }, '*');
      }
    } catch (e) {}
  }

  ['log', 'warn', 'error'].forEach(function(lvl) {
    const orig = console[lvl];
    console[lvl] = function() {
      emitLog(lvl, arguments);
      if (orig) return orig.apply(console, arguments);
    };
  });

  window.addEventListener('error', function(ev) {
    emitLog('error', [ev.message + (ev.lineno ? ' (line ' + ev.lineno + ')' : '')]);
  });

  window.addEventListener('unhandledrejection', function(ev) {
    emitLog('error', ['Unhandled Promise Rejection:', ev.reason]);
  });

  window.addEventListener('message', function(ev) {
    const msg = ev.data;
    if (!msg || msg.__hugliesBridgeResponse !== true) return;
    const entry = pending.get(msg.requestId);
    if (!entry) return;
    pending.delete(msg.requestId);
    if (msg.error) entry.reject(new Error(msg.error));
    else entry.resolve(msg.result);
  });

  function callHost(action, payload) {
    return new Promise(function(resolve, reject) {
      if (!window.parent || window.parent === window) {
        reject(new Error('Open inside Huglies Studio to access workspace database & secrets.'));
        return;
      }
      const requestId = 'hr_' + (++reqCounter) + '_' + Date.now();
      pending.set(requestId, { resolve, reject });
      window.parent.postMessage({
        __hugliesBridgeRequest: true,
        requestId: requestId,
        action: action,
        payload: payload
      }, '*');
      setTimeout(function() {
        if (pending.has(requestId)) {
          pending.delete(requestId);
          reject(new Error('Huglies runtime request timed out.'));
        }
      }, 20000);
    });
  }

  window.huglies = {
    db: {
      collections: function() { return callHost('db.collections', {}); },
      list: function(collectionName) { return callHost('db.list', { collectionName: collectionName }); },
      add: function(collectionName, data) { return callHost('db.add', { collectionName: collectionName, data: data }); },
      update: function(collectionName, id, data) { return callHost('db.update', { collectionName: collectionName, id: id, data: data }); },
      remove: function(collectionName, id) { return callHost('db.remove', { collectionName: collectionName, id: id }); }
    },
    secrets: {
      list: function() { return callHost('secrets.list', {}); },
      call: function(keyName, options) { return callHost('secrets.call', { keyName: keyName, options: options || {} }); }
    }
  };
})();
</script>
`;

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function assembleHtmlBundle(
  files: ProjectFilesMap,
  entryFile: string,
  seo?: { title?: string; description?: string; standalone?: boolean; slug?: string }
): string {
  const entry =
    files[entryFile]?.content || files['index.html']?.content || '<h1>No index.html found</h1>';
  let html = entry;

  // Inline local <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\s+[^>]*href=["']([^"']+)["'][^>]*>/gi,
    (fullTag, hrefPath: string) => {
      const clean = hrefPath.replace(/^\.\//, '');
      const matched = files[clean] || files[hrefPath];
      if (matched && clean.endsWith('.css')) {
        return `<style>\n${matched.content}\n</style>`;
      }
      return fullTag;
    }
  );

  // Inline local <script src="..."></script>
  html = html.replace(
    /<script\s+[^>]*src=["']([^"']+)["'][^>]*><\/script>/gi,
    (fullTag, srcPath: string) => {
      const clean = srcPath.replace(/^\.\//, '');
      const matched = files[clean] || files[srcPath];
      if (matched && (clean.endsWith('.js') || clean.endsWith('.mjs'))) {
        return `<script>\n${matched.content}\n</script>`;
      }
      return fullTag;
    }
  );

  // Resolve /api/uploads/... paths against current origin inside sandboxed srcDoc preview
  if (!seo?.standalone && typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    html = html.replace(
      /(["'(])(\/api\/uploads\/upl_[a-zA-Z0-9_-]+)/g,
      `$1${origin}$2`
    );
  }

  if (seo?.title) {
    const safeTitle = escapeHtmlAttr(seo.title);
    if (/<title>[\s\S]*?<\/title>/i.test(html)) {
      html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
    } else if (html.includes('<head>')) {
      html = html.replace('<head>', `<head>\n  <title>${safeTitle}</title>`);
    }
  }

  if (seo?.description) {
    const safeDesc = escapeHtmlAttr(seo.description);
    if (/<meta\s+name=["']description["'][^>]*>/i.test(html)) {
      html = html.replace(
        /<meta\s+name=["']description["'][^>]*>/i,
        `<meta name="description" content="${safeDesc}" />`
      );
    } else if (html.includes('<head>')) {
      html = html.replace('<head>', `<head>\n  <meta name="description" content="${safeDesc}" />`);
    }
  }

  const injectedBridge =
    seo?.standalone && seo?.slug
      ? `
<script>
// Huglies Live Published App Runtime Bridge (syncs directly with Studio Real App Data)
(function() {
  var PUB_SLUG = ${JSON.stringify(seo.slug)};
  var API_BASE = '/api/pub-data/' + encodeURIComponent(PUB_SLUG);
  async function rawFetch(url, options) {
    var res = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}));
    var data = await res.json().catch(function() { return {}; });
    if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
    return data;
  }
  var migrationPromise = (async function() {
    try {
      var flag = 'huglies_pub_migrated_' + PUB_SLUG;
      if (localStorage.getItem(flag)) return;
      var keys = Object.keys(localStorage).filter(function(k) { return k.indexOf('huglies_pub_db_') === 0; });
      for (var i = 0; i < keys.length; i++) {
        var colName = keys[i].slice('huglies_pub_db_'.length);
        var rows = JSON.parse(localStorage.getItem(keys[i]) || '[]');
        if (Array.isArray(rows) && colName) {
          for (var j = 0; j < rows.length; j++) {
            var r = rows[j];
            if (r && typeof r === 'object') {
              await rawFetch(API_BASE + '/add', {
                method: 'POST',
                body: JSON.stringify({ collectionName: colName, id: r.id, data: r })
              }).catch(function() {});
            }
          }
        }
      }
      localStorage.setItem(flag, '1');
    } catch (e) {}
  })();
  async function apiReq(url, options) {
    await migrationPromise;
    return rawFetch(url, options);
  }
  window.huglies = {
    db: {
      collections: async function() {
        var out = await apiReq(API_BASE + '/collections');
        return out.collections || [];
      },
      list: async function(collectionName) {
        var out = await apiReq(API_BASE + '/list?collection=' + encodeURIComponent(String(collectionName || 'items')));
        return out.records || [];
      },
      add: async function(collectionName, data) {
        var out = await apiReq(API_BASE + '/add', {
          method: 'POST',
          body: JSON.stringify({ collectionName: collectionName, data: data || {} })
        });
        return out.record;
      },
      update: async function(collectionName, id, data) {
        await apiReq(API_BASE + '/update', {
          method: 'PATCH',
          body: JSON.stringify({ collectionName: collectionName, id: id, data: data || {} })
        });
        return { ok: true };
      },
      remove: async function(collectionName, id) {
        await apiReq(API_BASE + '/remove', {
          method: 'DELETE',
          body: JSON.stringify({ collectionName: collectionName, id: id })
        });
        return { ok: true };
      }
    },
    secrets: {
      list: async function() { return []; },
      call: async function() { throw new Error('Server-proxied secrets run inside Huglies Studio workspace.'); }
    }
  };
})();
</script>`
      : seo?.standalone
        ? `
<script>
// Production standalone fallback storage when hosted outside Huglies Studio
(function() {
  if (window.huglies) return;
  function readCol(name) {
    try { return JSON.parse(localStorage.getItem('huglies_pub_db_' + name) || '[]'); } catch (e) { return []; }
  }
  function writeCol(name, rows) {
    try { localStorage.setItem('huglies_pub_db_' + name, JSON.stringify(rows)); } catch (e) {}
  }
  window.huglies = {
    db: {
      collections: async function() { return []; },
      list: async function(name) { return readCol(name); },
      add: async function(name, data) {
        var rows = readCol(name);
        var rec = Object.assign({ id: 'rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) }, data);
        rows.unshift(rec);
        writeCol(name, rows);
        return rec;
      },
      update: async function(name, id, data) {
        var rows = readCol(name).map(function(r) { return r.id === id ? Object.assign({}, r, data) : r; });
        writeCol(name, rows);
        return { ok: true };
      },
      remove: async function(name, id) {
        var rows = readCol(name).filter(function(r) { return r.id !== id; });
        writeCol(name, rows);
        return { ok: true };
      }
    },
    secrets: {
      list: async function() { return []; },
      call: async function() { throw new Error('Server-proxied secrets run inside Huglies Studio workspace.'); }
    }
  };
})();
</script>`
        : BRIDGE_SCRIPT;

  if (html.includes('<head>')) {
    html = html.replace('<head>', `<head>\n${injectedBridge}`);
  } else if (html.includes('<html>')) {
    html = html.replace('<html>', `<html><head>${injectedBridge}</head>`);
  } else {
    html = `${injectedBridge}\n${html}`;
  }

  return html;
}

export const LivePreview: React.FC<LivePreviewProps> = ({
  uid,
  projectId,
  files,
  entryFile,
  collections,
  secrets,
  onDataMutated,
  onFixRuntimeError,
}) => {
  const [viewport, setViewport] = useState<ViewportWidth>('desktop');
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [runtimeNote, setRuntimeNote] = useState('');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const bundledHtml = useMemo(() => assembleHtmlBundle(files, entryFile), [files, entryFile]);

  const collectionsRef = useRef(collections);
  const secretsRef = useRef(secrets);
  collectionsRef.current = collections;
  secretsRef.current = secrets;

  const pushLog = (level: ConsoleEntry['level'], message: string) => {
    const entry: ConsoleEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      level,
      message,
      time: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };
    setLogs((prev) => [...prev.slice(-99), entry]);
  };

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data;
      if (!msg) return;

      if (msg.__hugliesConsoleEvent === true) {
        const level = msg.level === 'error' || msg.level === 'warn' ? msg.level : 'log';
        pushLog(level, String(msg.message || ''));
        return;
      }

      if (msg.__hugliesBridgeRequest !== true) return;

      const reply = (result: unknown, error?: string) => {
        iframeRef.current?.contentWindow?.postMessage(
          {
            __hugliesBridgeResponse: true,
            requestId: msg.requestId,
            result,
            error,
          },
          '*'
        );
      };

      try {
        const { action, payload = {} } = msg;

        if (action === 'db.collections') {
          reply(
            collectionsRef.current.map((c) => ({
              id: c.id,
              name: c.name,
              description: c.description,
              fieldNames: c.fieldNames,
            }))
          );
          return;
        }

        if (
          action === 'db.list' ||
          action === 'db.add' ||
          action === 'db.update' ||
          action === 'db.remove'
        ) {
          const rawName = String(payload.collectionName || 'items')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 80);
          let col = collectionsRef.current.find((c) => c.name === rawName);
          if (!col && action === 'db.add') {
            const keys = Object.keys(payload.data || {}).slice(0, 20);
            col = await upsertAppCollection(uid, projectId, {
              name: rawName,
              description: 'Created automatically by Huglies Built App runtime.',
              fields: keys.map((k) => ({ name: k, type: typeof (payload.data || {})[k] })),
              configuredByAi: false,
            });
            onDataMutated();
          }

          if (!col) {
            reply([]);
            return;
          }

          if (action === 'db.list') {
            const rows = await listAppRecords(uid, projectId, col.id);
            reply(rows.map((r) => ({ id: r.id, ...r.payload })));
            return;
          }

          if (action === 'db.add') {
            const created = await addAppRecord(uid, projectId, col.id, payload.data || {});
            setRuntimeNote(`Saved record to ${col.name}`);
            pushLog('runtime', `db.add("${col.name}") -> created ${created.id}`);
            onDataMutated();
            reply({ id: created.id, ...created.payload });
            return;
          }

          if (action === 'db.update') {
            await updateAppRecord(uid, projectId, col.id, String(payload.id), payload.data || {});
            setRuntimeNote(`Updated record in ${col.name}`);
            pushLog('runtime', `db.update("${col.name}", "${String(payload.id)}")`);
            onDataMutated();
            reply({ ok: true });
            return;
          }

          if (action === 'db.remove') {
            await deleteAppRecord(uid, projectId, col.id, String(payload.id));
            setRuntimeNote(`Removed record from ${col.name}`);
            pushLog('runtime', `db.remove("${col.name}", "${String(payload.id)}")`);
            onDataMutated();
            reply({ ok: true });
            return;
          }
        }

        if (action === 'secrets.list') {
          reply(
            secretsRef.current.map((s) => ({
              keyName: s.keyName,
              provider: s.provider,
              category: s.category,
              hasValue: s.hasValue,
            }))
          );
          return;
        }

        if (action === 'secrets.call') {
          const keyName = String(payload.keyName || '').toUpperCase();
          const secret = secretsRef.current.find((s) => s.keyName === keyName);
          if (!secret || !secret.hasValue || !secret.encryptedValue) {
            const errMsg = `Secret "${keyName}" is not configured yet. Add your key in Secrets Vault.`;
            pushLog('error', errMsg);
            reply(null, errMsg);
            return;
          }

          const rawSecret = await decryptSecretValue(uid, secret.encryptedValue);
          const opts = payload.options || {};
          const proxyRes = await fetch('/api/app-runtime/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: opts.url,
              method: opts.method || 'GET',
              headers: opts.headers || {},
              body: opts.body,
              authScheme: opts.authScheme ?? 'Bearer',
              secretHeaderName: opts.secretHeaderName ?? 'Authorization',
              secretValue: rawSecret,
            }),
          });
          const data = await proxyRes.json();
          if (!proxyRes.ok) {
            pushLog('error', `secrets.call(${keyName}) failed: ${data.error || proxyRes.status}`);
            reply(null, data.error || 'Proxy request failed.');
            return;
          }
          setRuntimeNote(`Proxied ${keyName} request (${data.status})`);
          pushLog('runtime', `secrets.call(${keyName}) -> HTTP ${data.status}`);
          reply(data);
          return;
        }

        reply(null, `Unsupported runtime action: ${action}`);
      } catch (err) {
        const msgText = err instanceof Error ? err.message : 'Runtime bridge error';
        pushLog('error', msgText);
        reply(null, msgText);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [uid, projectId, onDataMutated]);

  const openInBlobTab = () => {
    const blob = new Blob([bundledHtml], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const errorCount = logs.filter((l) => l.level === 'error').length;

  const widthClass =
    viewport === 'mobile'
      ? 'w-[390px]'
      : viewport === 'tablet'
        ? 'w-[768px]'
        : 'w-full';

  return (
    <div className="flex flex-col h-full bg-black">
      <div className="h-11 px-4 border-b border-zinc-900 flex items-center justify-between gap-4 bg-zinc-950 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setViewport('desktop')}
            title="Desktop viewport"
            className={`p-1.5 rounded transition-colors cursor-pointer ${
              viewport === 'desktop' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewport('tablet')}
            title="Tablet viewport"
            className={`p-1.5 rounded transition-colors cursor-pointer ${
              viewport === 'tablet' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Tablet className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewport('mobile')}
            title="Mobile viewport"
            className={`p-1.5 rounded transition-colors cursor-pointer ${
              viewport === 'mobile' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
          </button>
          {runtimeNote && (
            <span className="ml-3 text-[11px] font-mono text-zinc-400 truncate max-w-[260px]">
              {runtimeNote}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setConsoleOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border rounded transition-colors cursor-pointer ${
              errorCount > 0
                ? 'border-red-800 text-red-300 hover:border-red-500'
                : consoleOpen
                  ? 'border-white text-white bg-zinc-900'
                  : 'border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-600'
            }`}
          >
            <Terminal className="w-3 h-3" />
            <span>Console ({logs.length})</span>
            {consoleOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setLogs([]);
              setRefreshSeed((s) => s + 1);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-zinc-300 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Reload</span>
          </button>
          <button
            type="button"
            onClick={openInBlobTab}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-zinc-300 hover:text-white border border-zinc-800 hover:border-zinc-600 rounded transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-[#070708] flex justify-center p-3 min-h-0">
        <iframe
          key={`${projectId}-${refreshSeed}`}
          ref={iframeRef}
          title="Huglies Built App Live Preview"
          srcDoc={bundledHtml}
          sandbox="allow-scripts allow-forms allow-modals"
          className={`${widthClass} h-full bg-black border border-zinc-800 rounded-lg transition-all duration-200`}
        />
      </div>

      {/* Collapsible Runtime Console & Error Inspector */}
      {consoleOpen && (
        <div className="h-44 border-t border-zinc-900 bg-zinc-950 flex flex-col shrink-0">
          <div className="px-4 py-1.5 border-b border-zinc-900 flex items-center justify-between text-[11px] text-zinc-400">
            <span className="font-mono">
              Runtime Console · {errorCount} error{errorCount === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              onClick={() => setLogs([])}
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-white cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1 font-mono text-[11px]">
            {logs.length === 0 ? (
              <p className="text-zinc-600 px-2 py-3">
                Console output, Real Data events, and runtime errors appear here.
              </p>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex items-start justify-between gap-3 px-2.5 py-1.5 rounded ${
                    entry.level === 'error'
                      ? 'bg-red-950/35 text-red-200 border border-red-900/50'
                      : entry.level === 'warn'
                        ? 'bg-amber-950/25 text-amber-200'
                        : entry.level === 'runtime'
                          ? 'text-emerald-300'
                          : 'text-zinc-300'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="text-zinc-500 shrink-0">{entry.time}</span>
                    <span className="uppercase text-[10px] opacity-70 shrink-0 w-12">
                      {entry.level}
                    </span>
                    <span className="break-all whitespace-pre-wrap">{entry.message}</span>
                  </div>
                  {entry.level === 'error' && onFixRuntimeError && (
                    <button
                      type="button"
                      onClick={() => onFixRuntimeError(entry.message)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-semibold bg-white text-black rounded hover:bg-zinc-200 shrink-0 cursor-pointer"
                    >
                      <Sparkles className="w-2.5 h-2.5" />
                      <span>Fix with AI</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
