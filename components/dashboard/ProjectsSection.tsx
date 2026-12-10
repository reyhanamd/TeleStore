'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Check, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { ApiKeyRecord, ApiKeyScope, Project } from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';

export function ProjectsSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create project form
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Create API key form
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<ApiKeyScope>('read_write');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<Project[]>('/v1/projects', token);
      setProjects(list);
      if (list.length > 0 && (!selectedId || !list.some((p) => p.id === selectedId))) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [token, selectedId]);

  const loadKeys = useCallback(async () => {
    if (!selectedId) {
      setKeys([]);
      return;
    }
    try {
      const list = await apiFetch<ApiKeyRecord[]>(`/v1/projects/${encodeURIComponent(selectedId)}/keys`, token);
      setKeys(list);
    } catch {
      setKeys([]);
    }
  }, [token, selectedId]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Project[]>('/v1/projects', token)
      .then((list) => {
        if (cancelled) return;
        setProjects(list);
        setError(null);
        setSelectedId((prev) => (list.length > 0 && (!prev || !list.some((p) => p.id === prev)) ? list[0].id : prev));
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load projects');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    apiFetch<ApiKeyRecord[]>(`/v1/projects/${encodeURIComponent(selectedId)}/keys`, token)
      .then((list) => {
        if (!cancelled) setKeys(list);
      })
      .catch(() => {
        if (!cancelled) setKeys([]);
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedId]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await apiFetch<Project>('/v1/projects', token, {
        method: 'POST',
        body: {
          id: newSlug.trim() || undefined,
          name: newName.trim(),
          description: newDesc.trim(),
        },
      });
      setNewName('');
      setNewSlug('');
      setNewDesc('');
      setSelectedId(created.id);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleProjectStatus(project: Project) {
    setError(null);
    try {
      await apiFetch(`/v1/projects/${encodeURIComponent(project.id)}`, token, {
        method: 'PATCH',
        body: { status: project.status === 'active' ? 'disabled' : 'active' },
      });
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update project status');
    }
  }

  async function handleDeleteProject(project: Project) {
    setError(null);
    try {
      await apiFetch(`/v1/projects/${encodeURIComponent(project.id)}`, token, {
        method: 'DELETE',
      });
      if (selectedId === project.id) setSelectedId(null);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project');
    }
  }

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !keyName.trim()) return;
    setError(null);
    setRevealedKey(null);
    try {
      const res = await apiFetch<{ key: ApiKeyRecord; rawKey: string }>(
        `/v1/projects/${encodeURIComponent(selectedId)}/keys`,
        token,
        {
          method: 'POST',
          body: { name: keyName.trim(), permissions: keyScope },
        }
      );
      setKeyName('');
      setRevealedKey(res.rawKey);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate API key');
    }
  }

  async function handleRotateKey(keyId: string) {
    if (!selectedId) return;
    setError(null);
    setRevealedKey(null);
    try {
      const res = await apiFetch<{ key: ApiKeyRecord; rawKey: string }>(
        `/v1/projects/${encodeURIComponent(selectedId)}/keys/${encodeURIComponent(keyId)}`,
        token,
        { method: 'POST' }
      );
      setRevealedKey(res.rawKey);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate API key');
    }
  }

  async function handleRevokeKey(keyId: string) {
    if (!selectedId) return;
    setError(null);
    try {
      await apiFetch(
        `/v1/projects/${encodeURIComponent(selectedId)}/keys/${encodeURIComponent(keyId)}`,
        token,
        { method: 'DELETE' }
      );
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke API key');
    }
  }

  function copyKey(value: string) {
    void navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const selectedProject = projects.find((p) => p.id === selectedId) ?? null;

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      {/* Create Project Form */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-950">Create Project</h2>
          <p className="mt-1 text-xs text-neutral-600">
            Each connected website receives an isolated project identity, collections, and hashed API credentials.
          </p>
        </div>
        <form onSubmit={handleCreateProject} className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
          <input
            type="text"
            placeholder="Project Name (e.g. Tafseel Platform)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
          />
          <input
            type="text"
            placeholder="Optional ID (e.g. tafseel-web)"
            value={newSlug}
            onChange={(e) => setNewSlug(e.target.value)}
            className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm font-mono text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
          />
          <input
            type="text"
            placeholder="Description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {submitting ? 'Creating...' : 'Create Project'}
          </button>
        </form>
      </section>

      {/* Projects Table */}
      <section className="pt-8 border-t border-neutral-200">
        <h2 className="font-display text-sm font-semibold text-neutral-950 mb-3">
          Projects Directory
        </h2>
        {loading && projects.length === 0 ? (
          <div className="h-32 bg-neutral-50 animate-pulse" />
        ) : projects.length === 0 ? (
          <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
            No projects yet. Create your first project above (requires Telegram MTProto channel connection for remote event storage).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                  <th className="py-2.5 pr-4">Project ID</th>
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Collections</th>
                  <th className="py-2.5 px-4 text-right">Records</th>
                  <th className="py-2.5 px-4 text-right">Files</th>
                  <th className="py-2.5 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {projects.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    className={`cursor-pointer transition-colors ${
                      selectedId === p.id ? 'bg-neutral-100/70' : 'hover:bg-neutral-50'
                    }`}
                  >
                    <td className="py-3 pr-4 font-mono text-xs text-neutral-950">{p.id}</td>
                    <td className="py-3 px-4 font-medium text-neutral-950">
                      <div>{p.name}</div>
                      {p.description && (
                        <div className="text-xs text-neutral-500 font-normal">{p.description}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs uppercase">{p.status}</td>
                    <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">
                      {p.collectionCount ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">
                      {p.recordCount ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">
                      {p.fileCount ?? 0}
                    </td>
                    <td
                      className="py-3 pl-4 text-right space-x-3 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => void handleToggleProjectStatus(p)}
                        className="text-xs font-medium text-neutral-700 hover:text-neutral-950 underline underline-offset-4"
                      >
                        {p.status === 'active' ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        onClick={() => void handleDeleteProject(p)}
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
      </section>

      {/* Selected Project API Keys */}
      {selectedProject && (
        <section className="pt-8 border-t border-neutral-200 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-neutral-950">
                API Credentials · {selectedProject.name}
              </h3>
              <p className="text-xs text-neutral-600 mt-0.5">
                Plaintext API keys are shown only once on creation or rotation. Only SHA-256 hashes are stored.
              </p>
            </div>
            <span className="font-mono text-xs text-neutral-500">{selectedProject.id}</span>
          </div>

          {revealedKey && (
            <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-neutral-950">
                  New API Key Generated (Copy Now — Not Recoverable Later)
                </div>
                <code className="mt-1 block font-mono text-xs text-neutral-950 break-all">
                  {revealedKey}
                </code>
              </div>
              <button
                onClick={() => copyKey(revealedKey)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Key'}
              </button>
            </div>
          )}

          <form onSubmit={handleCreateKey} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="text"
              placeholder="Key Label (e.g. Production Backend)"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              required
              className="sm:col-span-2 bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
            <select
              value={keyScope}
              onChange={(e) => setKeyScope(e.target.value as ApiKeyScope)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950"
            >
              <option value="read_write">Read &amp; Write</option>
              <option value="read">Read Only</option>
              <option value="write">Write Only</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Generate Key
            </button>
          </form>

          {keys.length === 0 ? (
            <p className="text-xs text-neutral-500">No API keys issued for this project yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                    <th className="py-2 pr-3">Label</th>
                    <th className="py-2 px-3">Prefix</th>
                    <th className="py-2 px-3">Scope</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Last Used</th>
                    <th className="py-2 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {keys.map((k) => (
                    <tr key={k.id}>
                      <td className="py-2.5 pr-3 font-medium text-neutral-950">{k.name}</td>
                      <td className="py-2.5 px-3 font-mono text-xs text-neutral-700">{k.keyPrefix}...</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{k.permissions}</td>
                      <td className="py-2.5 px-3 font-mono text-xs uppercase">{k.status}</td>
                      <td className="py-2.5 px-3 font-mono text-xs text-neutral-600 tabular-nums">
                        {formatTimestamp(k.lastUsedAt)}
                      </td>
                      <td className="py-2.5 pl-3 text-right space-x-3 whitespace-nowrap">
                        {k.status === 'active' && (
                          <>
                            <button
                              onClick={() => void handleRotateKey(k.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:text-neutral-950 underline underline-offset-4"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Rotate
                            </button>
                            <button
                              onClick={() => void handleRevokeKey(k.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:text-neutral-950 underline underline-offset-4"
                            >
                              <Trash2 className="w-3 h-3" />
                              Revoke
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
