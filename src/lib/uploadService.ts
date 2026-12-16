import JSZip from 'jszip';
import { auth } from './firebase';
import {
  AgentAttachmentPayload,
  ProjectFilesMap,
  UploadedAsset,
} from '../types/huglies';

const TEXT_EXTENSIONS = new Set([
  'html',
  'htm',
  'css',
  'scss',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'json',
  'md',
  'txt',
  'csv',
  'svg',
  'xml',
  'yaml',
  'yml',
  'sql',
  'env',
  'py',
  'sh',
]);

const CODE_LANG_MAP: Record<string, string> = {
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'css',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  json: 'json',
  md: 'markdown',
  svg: 'xml',
  xml: 'xml',
  sql: 'sql',
  py: 'python',
};

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isTextLikeFile(name: string, mimeType = ''): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (mimeType.startsWith('text/')) return true;
  if (mimeType === 'application/json' || mimeType === 'application/javascript' || mimeType === 'image/svg+xml') {
    return true;
  }
  return false;
}

function inferLanguage(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  return CODE_LANG_MAP[ext] || 'text';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function getBearer(): Promise<string> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (!token) throw new Error('Please sign in to upload files.');
  return token;
}

export async function uploadBlobToServer(
  blob: Blob,
  fileName: string,
  mimeType: string,
  projectId: string
): Promise<UploadedAsset> {
  const token = await getBearer();
  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': mimeType || 'application/octet-stream',
      'x-upload-name': encodeURIComponent(fileName),
      'x-upload-mime': mimeType || 'application/octet-stream',
      'x-upload-project-id': projectId,
    },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.upload) {
    throw new Error(data.error || `Failed to upload ${fileName}`);
  }
  return data.upload as UploadedAsset;
}

export async function uploadFileToServer(file: File, projectId: string): Promise<UploadedAsset> {
  return uploadBlobToServer(file, file.name, file.type || 'application/octet-stream', projectId);
}

export async function listMyUploads(projectId?: string): Promise<UploadedAsset[]> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (!token) return [];
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetch(`/api/uploads/mine${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { uploads?: UploadedAsset[] };
  return Array.isArray(data.uploads) ? data.uploads : [];
}

export async function deleteUploadedAsset(fileId: string): Promise<void> {
  const token = await getBearer();
  const res = await fetch(`/api/uploads/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Could not delete upload.');
  }
}

export async function inspectZipManifest(source: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(source);
  return Object.values(zip.files)
    .filter((entry) => !entry.dir && !entry.name.startsWith('__MACOSX/'))
    .map((entry) => entry.name)
    .slice(0, 120);
}

export async function extractZipIntoProject(
  source: Blob | string,
  projectId: string,
  existingFiles: ProjectFilesMap
): Promise<{
  nextFiles: ProjectFilesMap;
  addedCodeFiles: string[];
  uploadedMedia: UploadedAsset[];
}> {
  let zipBlob: Blob;
  if (typeof source === 'string') {
    const res = await fetch(source);
    if (!res.ok) throw new Error('Could not download ZIP archive.');
    zipBlob = await res.blob();
  } else {
    zipBlob = source;
  }

  const zip = await JSZip.loadAsync(zipBlob);
  const nextFiles: ProjectFilesMap = { ...existingFiles };
  const addedCodeFiles: string[] = [];
  const uploadedMedia: UploadedAsset[] = [];

  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && !entry.name.startsWith('__MACOSX/') && !entry.name.includes('..')
  );

  // Strip shared single root folder if every entry shares one (e.g. my-app/index.html -> index.html)
  const topSegments = new Set(
    entries.map((e) => e.name.split('/')[0]).filter(Boolean)
  );
  const stripPrefix =
    topSegments.size === 1 && entries.every((e) => e.name.includes('/'))
      ? `${Array.from(topSegments)[0]}/`
      : '';

  const MEDIA_EXT_MIME: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    ogv: 'video/ogg',
  };

  for (const entry of entries.slice(0, 40)) {
    const cleanPath = stripPrefix && entry.name.startsWith(stripPrefix)
      ? entry.name.slice(stripPrefix.length)
      : entry.name;
    if (!cleanPath || cleanPath.startsWith('.')) continue;
    const ext = cleanPath.split('.').pop()?.toLowerCase() || '';

    if (isTextLikeFile(cleanPath)) {
      const content = await entry.async('string');
      if (content.length <= 400_000) {
        nextFiles[cleanPath] = {
          language: inferLanguage(cleanPath),
          content,
        };
        addedCodeFiles.push(cleanPath);
      }
    } else if (MEDIA_EXT_MIME[ext]) {
      const rawBytes = await entry.async('uint8array');
      if (rawBytes.byteLength > 0 && rawBytes.byteLength <= 45 * 1024 * 1024) {
        const mediaBlob = new Blob([rawBytes.slice().buffer], { type: MEDIA_EXT_MIME[ext] });
        const fileName = cleanPath.split('/').pop() || `asset.${ext}`;
        const uploaded = await uploadBlobToServer(
          mediaBlob,
          fileName,
          MEDIA_EXT_MIME[ext],
          projectId
        );
        uploadedMedia.push(uploaded);
      }
    }
  }

  return { nextFiles, addedCodeFiles, uploadedMedia };
}

export async function prepareAttachmentFromFile(
  file: File,
  projectId: string
): Promise<{ asset: UploadedAsset; payload: AgentAttachmentPayload }> {
  const asset = await uploadFileToServer(file, projectId);
  const payload: AgentAttachmentPayload = {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    url: asset.url,
  };

  if (asset.kind === 'zip') {
    try {
      payload.zipManifest = await inspectZipManifest(file);
    } catch {
      payload.zipManifest = [];
    }
  } else if (asset.kind === 'file' && isTextLikeFile(file.name, file.type) && file.size <= 120_000) {
    try {
      payload.textExcerpt = (await file.text()).slice(0, 5000);
    } catch {
      // ignore read failure
    }
  } else if ((asset.kind === 'image' || asset.kind === 'video') && file.size <= 3_500_000) {
    try {
      const buf = await file.arrayBuffer();
      payload.inlineBase64 = arrayBufferToBase64(buf);
    } catch {
      // fallback to hosted URL reference only
    }
  }

  return { asset, payload };
}

export function buildPayloadFromExistingAsset(asset: UploadedAsset): AgentAttachmentPayload {
  return {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    url: asset.url,
  };
}
