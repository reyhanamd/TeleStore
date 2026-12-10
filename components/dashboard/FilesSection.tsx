'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import type { FileEntry, FilePart, Project } from '@telestore/shared';
import { apiFetch, formatBytes, formatTimestamp } from './api-client';

export function FilesSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ file: FileEntry; parts: FilePart[] } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<string | null>(null);
  const [encrypt, setEncrypt] = useState(false);
  const [encryptionKey, setEncryptionKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const projs = await apiFetch<Project[]>('/v1/projects', token);
      setProjects(projs);
      const activeProj = projectId || projs[0]?.id || '';
      if (!projectId && activeProj) setProjectId(activeProj);

      const params = new URLSearchParams({ limit: '50' });
      if (activeProj) params.set('projectId', activeProj);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiFetch<{ items: FileEntry[] }>(`/v1/files?${params.toString()}`, token);
      setFiles(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load files');
    }
  }, [token, projectId, search]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Project[]>('/v1/projects', token)
      .then(async (projs) => {
        if (cancelled) return;
        setProjects(projs);
        const activeProj = projectId || projs[0]?.id || '';
        if (!projectId && activeProj) setProjectId(activeProj);
        const params = new URLSearchParams({ limit: '50' });
        if (activeProj) params.set('projectId', activeProj);
        if (search.trim()) params.set('search', search.trim());
        const res = await apiFetch<{ items: FileEntry[] }>(`/v1/files?${params.toString()}`, token);
        if (!cancelled) {
          setFiles(res.items);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load files');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, projectId, search, refreshSignal]);

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !projectId) return;
    setError(null);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('projectId', projectId);
    formData.append('file', file);
    if (encrypt) {
      formData.append('encrypt', 'true');
      formData.append('encryptionKey', encryptionKey);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/v1/files');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      setUploadProgress(null);
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && parsed.success) {
          void load();
        } else {
          setError(parsed.error?.message ?? 'File upload failed');
        }
      } catch {
        setError('Unexpected response during file upload');
      }
    };
    xhr.onerror = () => {
      setUploadProgress(null);
      setError('Network error interrupted upload. Re-upload with the same file or retry the operation in Operations.');
    };
    xhr.send(formData);
    e.target.value = '';
  }

  async function inspectFile(file: FileEntry) {
    setError(null);
    try {
      const detail = await apiFetch<{ file: FileEntry; parts: FilePart[] }>(
        `/v1/files/${encodeURIComponent(file.id)}?projectId=${encodeURIComponent(file.projectId)}`,
        token
      );
      setSelectedFile(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load file metadata');
    }
  }

  async function handleDownload(file: FileEntry) {
    setError(null);
    setDownloadProgress(`Downloading & verifying ${file.filename}...`);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (file.encrypted && encryptionKey) {
        headers['X-TeleStore-Encryption-Key'] = encryptionKey;
      }
      const res = await fetch(
        `/v1/files/${encodeURIComponent(file.id)}/content?projectId=${encodeURIComponent(file.projectId)}`,
        { headers }
      );
      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        throw new Error(errPayload?.error?.message ?? `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download verification failed');
    } finally {
      setDownloadProgress(null);
    }
  }

  async function handleDelete(file: FileEntry) {
    setError(null);
    try {
      await apiFetch(
        `/v1/files/${encodeURIComponent(file.id)}?projectId=${encodeURIComponent(file.projectId)}`,
        token,
        { method: 'DELETE' }
      );
      if (selectedFile?.file.id === file.id) setSelectedFile(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete file');
    }
  }

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      {/* Upload Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-neutral-950">Upload File</h2>
            <p className="text-xs text-neutral-600 mt-0.5">
              Files are SHA-256 checksummed, chunked per configured limits, and uploaded as Telegram documents with a verified manifest.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer whitespace-nowrap self-start">
            <Upload className="w-3.5 h-3.5" />
            Choose File to Upload
            <input type="file" onChange={handleFileUpload} className="hidden" disabled={!projectId} />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
          >
            <option value="">Select Project...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id})
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
            <input
              type="checkbox"
              checked={encrypt}
              onChange={(e) => setEncrypt(e.target.checked)}
            />
            Encrypt file (AES-256-GCM)
          </label>
          <input
            type="password"
            placeholder="Encryption / decryption key"
            value={encryptionKey}
            onChange={(e) => setEncryptionKey(e.target.value)}
            className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
          />
        </div>

        {uploadProgress !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-mono tabular-nums">
              <span>Uploading to TeleStore...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full h-1 bg-neutral-200">
              <div className="h-full bg-neutral-950 transition-all" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}
        {downloadProgress && <div className="text-xs font-mono text-neutral-700">{downloadProgress}</div>}
      </section>

      {/* File Directory & Manifest Inspector */}
      <section className="pt-8 border-t border-neutral-200 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-neutral-950">Stored Files</h2>
            <input
              type="search"
              placeholder="Search filename or MIME..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs focus:outline-none focus:border-neutral-950"
            />
          </div>

          {files.length === 0 ? (
            <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
              No files uploaded for this project yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                    <th className="py-2 pr-3">Filename</th>
                    <th className="py-2 px-3 text-right">Size</th>
                    <th className="py-2 px-3 text-right">Parts</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {files.map((f) => (
                    <tr
                      key={f.id}
                      onClick={() => void inspectFile(f)}
                      className={`cursor-pointer ${
                        selectedFile?.file.id === f.id ? 'bg-neutral-100/80' : 'hover:bg-neutral-50'
                      }`}
                    >
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-neutral-950">{f.filename}</div>
                        <div className="font-mono text-xs text-neutral-500">
                          {f.id} · {f.mimeType}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-right tabular-nums whitespace-nowrap">
                        {formatBytes(f.totalBytes)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-right tabular-nums">
                        {f.partCount}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs uppercase">{f.status}</td>
                      <td
                        className="py-2.5 pl-3 text-right space-x-3 whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => void handleDownload(f)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4"
                        >
                          <Download className="w-3 h-3" />
                          Download
                        </button>
                        <button
                          onClick={() => void handleDelete(f)}
                          className="text-xs font-medium text-neutral-700 hover:text-neutral-950 underline underline-offset-4"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 lg:border-l lg:border-neutral-200 lg:pl-7 space-y-3">
          <h3 className="font-display text-sm font-semibold text-neutral-950">Manifest &amp; Integrity</h3>
          {!selectedFile ? (
            <p className="text-xs text-neutral-500">Select a file to inspect SHA-256 checksums and chunk part references.</p>
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <span className="text-neutral-500">Whole-File SHA-256:</span>
                <div className="font-mono break-all text-neutral-950 mt-0.5">{selectedFile.file.sha256}</div>
              </div>
              <div className="font-mono text-neutral-600">
                Manifest Msg #{selectedFile.file.manifestMessageId ?? '—'} · Encrypted: {selectedFile.file.encrypted ? 'Yes' : 'No'}
              </div>
              <div className="font-mono text-neutral-500">
                Uploaded: {formatTimestamp(selectedFile.file.createdAt)}
              </div>
              <div className="border-t border-neutral-200 pt-3">
                <div className="font-semibold text-neutral-950 mb-2">Parts ({selectedFile.parts.length})</div>
                <div className="divide-y divide-neutral-200 max-h-48 overflow-y-auto">
                  {selectedFile.parts.map((part) => (
                    <div key={part.id} className="py-2 font-mono text-[11px]">
                      <div className="flex justify-between">
                        <span>Part {part.partNumber}</span>
                        <span>Msg #{part.telegramMessageId ?? '—'} · {formatBytes(part.bytes)}</span>
                      </div>
                      <div className="text-neutral-500 truncate mt-0.5">{part.sha256}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
