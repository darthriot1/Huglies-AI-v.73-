import React, { useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  Upload,
} from 'lucide-react';
import { ProjectFilesMap, UploadKind, UploadedAsset } from '../types/huglies';
import {
  deleteUploadedAsset,
  extractZipIntoProject,
  formatFileSize,
  isTextLikeFile,
  uploadFileToServer,
} from '../lib/uploadService';

interface UploadPanelProps {
  projectId: string;
  projectName: string;
  projectFiles: ProjectFilesMap;
  uploads: UploadedAsset[];
  onRefreshUploads: () => Promise<void>;
  onMergeProjectFiles: (
    nextFiles: ProjectFilesMap,
    openFilePath?: string
  ) => Promise<void>;
  onAttachToPrompt: (asset: UploadedAsset) => void;
}

const ACCEPT_ATTR =
  'image/*,video/*,.zip,application/zip,.pdf,.txt,.md,.json,.csv,.html,.htm,.css,.js,.mjs,.jsx,.ts,.tsx,.svg,.xml,.yaml,.yml,.sql,.py';

export const UploadPanel: React.FC<UploadPanelProps> = ({
  projectId,
  projectName,
  projectFiles,
  uploads,
  onRefreshUploads,
  onMergeProjectFiles,
  onAttachToPrompt,
}) => {
  const [filter, setFilter] = useState<'all' | UploadKind>('all');
  const [dragging, setDragging] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const picked = Array.from(fileList);
    if (picked.length === 0) return;
    setErrorMsg('');
    setStatusMsg('');
    setUploadingCount(picked.length);
    let uploaded = 0;

    try {
      for (const file of picked) {
        await uploadFileToServer(file, projectId);
        uploaded += 1;
      }
      await onRefreshUploads();
      setStatusMsg(
        `Uploaded ${uploaded} ${uploaded === 1 ? 'item' : 'items'} to ${projectName}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingCount(0);
    }
  };

  const handleExtractZip = async (asset: UploadedAsset) => {
    setBusyId(asset.id);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await extractZipIntoProject(asset.url, projectId, projectFiles);
      if (res.addedCodeFiles.length > 0) {
        const entry = res.addedCodeFiles.includes('index.html')
          ? 'index.html'
          : res.addedCodeFiles[0];
        await onMergeProjectFiles(res.nextFiles, entry);
      }
      if (res.uploadedMedia.length > 0) {
        await onRefreshUploads();
      }
      setStatusMsg(
        `Extracted ${res.addedCodeFiles.length} code/text file(s) and ${res.uploadedMedia.length} media file(s) from ${asset.name}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not extract ZIP archive.');
    } finally {
      setBusyId(null);
    }
  };

  const handleImportCodeFile = async (asset: UploadedAsset) => {
    setBusyId(asset.id);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await fetch(asset.url);
      if (!res.ok) throw new Error('Could not read uploaded file.');
      const text = await res.text();
      if (text.length > 400_000) {
        throw new Error('File is too large for inline code editing (max 400 KB).');
      }
      const ext = asset.name.split('.').pop()?.toLowerCase() || 'text';
      const langMap: Record<string, string> = {
        html: 'html',
        htm: 'html',
        css: 'css',
        js: 'javascript',
        ts: 'typescript',
        tsx: 'typescript',
        jsx: 'javascript',
        json: 'json',
        md: 'markdown',
        svg: 'xml',
      };
      const nextFiles: ProjectFilesMap = {
        ...projectFiles,
        [asset.name]: {
          language: langMap[ext] || 'text',
          content: text,
        },
      };
      await onMergeProjectFiles(nextFiles, asset.name);
      setStatusMsg(`Imported ${asset.name} into Code editor.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not import file.');
    } finally {
      setBusyId(null);
    }
  };

  const filtered =
    filter === 'all' ? uploads : uploads.filter((u) => u.kind === filter);

  const counts = {
    all: uploads.length,
    image: uploads.filter((u) => u.kind === 'image').length,
    video: uploads.filter((u) => u.kind === 'video').length,
    zip: uploads.filter((u) => u.kind === 'zip').length,
    file: uploads.filter((u) => u.kind === 'file').length,
  };

  const filterTabs: Array<{ id: 'all' | UploadKind; label: string }> = [
    { id: 'all', label: `All (${counts.all})` },
    { id: 'image', label: `Pics (${counts.image})` },
    { id: 'video', label: `Videos (${counts.video})` },
    { id: 'zip', label: `ZIPs (${counts.zip})` },
    { id: 'file', label: `Files (${counts.file})` },
  ];

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-6">
      <div className="border-b border-zinc-900 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Uploads &amp; Media Library
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Upload files, pictures, ZIP archives, and videos for{' '}
            <span className="text-white">{projectName}</span>. Use them directly in AI prompts,
            live previews, and published apps.
          </p>
        </div>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploadingCount > 0}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-zinc-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>
            {uploadingCount > 0
              ? `Uploading ${uploadingCount}...`
              : 'Upload Files, Pics, ZIPs or Videos'}
          </span>
        </button>

        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          onChange={(e) => {
            if (e.target.files) handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) {
            handleFilesSelected(e.dataTransfer.files);
          }
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`border border-dashed rounded-xl p-8 text-center transition-colors cursor-pointer ${
          dragging
            ? 'border-white bg-zinc-900/70'
            : 'border-zinc-800 bg-zinc-950 hover:border-zinc-600'
        }`}
      >
        <Upload className="w-7 h-7 text-zinc-300 mx-auto mb-3" />
        <p className="text-sm font-medium text-white">
          Drop files, pictures, ZIP archives, or videos here
        </p>
        <p className="text-xs text-zinc-400 mt-1">
          Supports PNG, JPG, WebP, GIF, MP4, WebM, MOV, ZIP archives, HTML/CSS/JS/TS, JSON, CSV, and PDF (up to 50 MB each)
        </p>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-xl border border-zinc-700 bg-zinc-950 text-xs text-white">
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl border border-red-900 bg-red-950/30 text-xs text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Segmented Category Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-950 border border-zinc-900 rounded-lg w-fit">
        {filterTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === tab.id
                ? 'bg-white text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Uploaded Assets Grid */}
      {filtered.length === 0 ? (
        <div className="border border-zinc-900 bg-zinc-950 rounded-xl p-12 text-center text-sm text-zinc-500">
          No {filter === 'all' ? 'uploads' : `${filter}s`} yet for {projectName}. Drop files above
          to upload them.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((asset) => {
            const isCopied = copiedId === asset.id;
            const isBusy = busyId === asset.id;
            return (
              <div
                key={asset.id}
                className="border border-zinc-800 bg-zinc-950 rounded-xl overflow-hidden flex flex-col justify-between"
              >
                {/* Media / Type Preview */}
                <div>
                  {asset.kind === 'image' ? (
                    <div className="aspect-video bg-black border-b border-zinc-900 overflow-hidden">
                      <img
                        src={asset.url}
                        alt={asset.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : asset.kind === 'video' ? (
                    <div className="aspect-video bg-black border-b border-zinc-900 overflow-hidden">
                      <video
                        controls
                        preload="metadata"
                        src={asset.url}
                        className="w-full h-full object-contain bg-black"
                      />
                    </div>
                  ) : (
                    <div className="h-28 bg-black border-b border-zinc-900 flex items-center justify-center">
                      {asset.kind === 'zip' ? (
                        <Archive className="w-8 h-8 text-zinc-300" />
                      ) : (
                        <FileText className="w-8 h-8 text-zinc-300" />
                      )}
                    </div>
                  )}

                  <div className="p-4">
                    <div className="flex items-center gap-2">
                      {asset.kind === 'image' && <ImageIcon className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      {asset.kind === 'video' && <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      {asset.kind === 'zip' && <Archive className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      {asset.kind === 'file' && <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      <p className="text-sm font-medium text-white truncate" title={asset.name}>
                        {asset.name}
                      </p>
                    </div>
                    <p className="font-mono text-[11px] text-zinc-500 mt-1 tabular-nums">
                      {asset.kind} · {formatFileSize(asset.sizeBytes)}
                    </p>
                    <p className="font-mono text-[11px] text-zinc-400 mt-1.5 truncate">
                      {asset.url}
                    </p>
                  </div>
                </div>

                {/* Actions */}
                <div className="px-4 py-3 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onAttachToPrompt(asset)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-zinc-200 cursor-pointer"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span>Use in AI</span>
                    </button>

                    {asset.kind === 'zip' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleExtractZip(asset)}
                        className="px-2.5 py-1.5 text-xs border border-zinc-700 hover:border-white text-white rounded-lg cursor-pointer"
                      >
                        {isBusy ? 'Extracting...' : 'Extract ZIP'}
                      </button>
                    )}

                    {asset.kind === 'file' && isTextLikeFile(asset.name, asset.mimeType) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleImportCodeFile(asset)}
                        className="px-2.5 py-1.5 text-xs border border-zinc-700 hover:border-white text-white rounded-lg cursor-pointer"
                      >
                        {isBusy ? 'Importing...' : 'To Code'}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(asset.url);
                        setCopiedId(asset.id);
                        setTimeout(() => setCopiedId(null), 1800);
                      }}
                      title="Copy asset URL"
                      className="p-1.5 text-zinc-400 hover:text-white border border-zinc-800 rounded-lg cursor-pointer"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteUploadedAsset(asset.id);
                        await onRefreshUploads();
                      }}
                      title="Delete upload"
                      className="p-1.5 text-zinc-400 hover:text-red-400 border border-zinc-800 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
