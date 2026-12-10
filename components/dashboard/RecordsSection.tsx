'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, History, Plus, RotateCcw } from 'lucide-react';
import type { Project, RecordItem, RecordVersion } from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';

export function RecordsSection({
  token,
  refreshSignal,
  initialProjectId,
  initialCollection,
}: {
  token: string;
  refreshSignal: number;
  initialProjectId?: string;
  initialCollection?: string;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState(initialProjectId || '');
  const [collectionFilter, setCollectionFilter] = useState(initialCollection || '');
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null);
  const [versions, setVersions] = useState<RecordVersion[]>([]);
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [editJson, setEditJson] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // New record form
  const [newCollection, setNewCollection] = useState(initialCollection || 'articles');
  const [newRecordId, setNewRecordId] = useState('');
  const [newJson, setNewJson] = useState('{\n  "title": "Example Record",\n  "status": "published"\n}');
  const [encryptNew, setEncryptNew] = useState(false);
  const [encryptionKey, setEncryptionKey] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      const projs = await apiFetch<Project[]>('/v1/projects', token);
      setProjects(projs);
      const activeProj = projectId || projs[0]?.id || '';
      if (!projectId && activeProj) setProjectId(activeProj);

      const params = new URLSearchParams({ limit: '50' });
      if (activeProj) params.set('projectId', activeProj);
      if (collectionFilter.trim()) params.set('collection', collectionFilter.trim());
      if (search.trim()) params.set('search', search.trim());

      const list = await apiFetch<{ items: RecordItem[]; total: number }>(
        `/v1/records?${params.toString()}`,
        token
      );
      setRecords(list.items);
      setTotal(list.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load records');
    }
  }, [token, projectId, collectionFilter, search]);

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
        if (collectionFilter.trim()) params.set('collection', collectionFilter.trim());
        if (search.trim()) params.set('search', search.trim());
        const list = await apiFetch<{ items: RecordItem[]; total: number }>(
          `/v1/records?${params.toString()}`,
          token
        );
        if (!cancelled) {
          setRecords(list.items);
          setTotal(list.total);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load records');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, projectId, collectionFilter, search, refreshSignal]);

  async function selectRecord(rec: RecordItem) {
    setSelectedRecord(rec);
    setEditJson(JSON.stringify(rec.data, null, 2));
    setJsonError(null);
    try {
      const vers = await apiFetch<RecordVersion[]>(
        `/v1/records/${encodeURIComponent(rec.id)}/versions?projectId=${encodeURIComponent(rec.projectId)}`,
        token
      );
      setVersions(vers);
    } catch {
      setVersions([]);
    }
  }

  function validateJsonText(text: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setJsonError('Payload must be a valid JSON object');
        return null;
      }
      setJsonError(null);
      return parsed as Record<string, unknown>;
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax');
      return null;
    }
  }

  async function handleCreateRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId) {
      setError('Select a project first');
      return;
    }
    const parsed = validateJsonText(newJson);
    if (!parsed) return;
    setError(null);
    try {
      const created = await apiFetch<{ record: RecordItem }>('/v1/records', token, {
        method: 'POST',
        body: {
          projectId,
          collection: newCollection.trim(),
          recordId: newRecordId.trim() || undefined,
          data: parsed,
          encrypt: encryptNew,
          encryptionKey: encryptNew ? encryptionKey : undefined,
        },
      });
      setNewRecordId('');
      await load();
      await selectRecord(created.record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create record');
    }
  }

  async function handleUpdateSelected() {
    if (!selectedRecord) return;
    const parsed = validateJsonText(editJson);
    if (!parsed) return;
    setError(null);
    try {
      const updated = await apiFetch<{ record: RecordItem }>(
        `/v1/records/${encodeURIComponent(selectedRecord.id)}`,
        token,
        {
          method: 'PATCH',
          body: {
            projectId: selectedRecord.projectId,
            data: parsed,
            expectedVersion: selectedRecord.currentVersion,
          },
        }
      );
      await load();
      await selectRecord(updated.record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update record');
    }
  }

  async function handleRestoreVersion(version: number) {
    if (!selectedRecord) return;
    setError(null);
    try {
      const restored = await apiFetch<{ record: RecordItem }>(
        `/v1/records/${encodeURIComponent(selectedRecord.id)}/versions/${version}?projectId=${encodeURIComponent(selectedRecord.projectId)}`,
        token,
        { method: 'POST' }
      );
      await load();
      await selectRecord(restored.record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore version');
    }
  }

  async function handleDeleteRecord(rec: RecordItem) {
    setError(null);
    try {
      await apiFetch(
        `/v1/records/${encodeURIComponent(rec.id)}?projectId=${encodeURIComponent(rec.projectId)}`,
        token,
        { method: 'DELETE' }
      );
      if (selectedRecord?.id === rec.id) {
        setSelectedRecord(null);
        setVersions([]);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete record');
    }
  }

  function copyId(id: string) {
    void navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      {/* Insert Record Section */}
      <section className="space-y-4">
        <h2 className="font-display text-sm font-semibold text-neutral-950">Insert Record</h2>
        <form onSubmit={handleCreateRecord} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950"
            >
              <option value="">Select Project...</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Collection (e.g. articles)"
              value={newCollection}
              onChange={(e) => setNewCollection(e.target.value)}
              required
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm font-mono text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
            <input
              type="text"
              placeholder="Optional Record ID"
              value={newRecordId}
              onChange={(e) => setNewRecordId(e.target.value)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 text-sm font-mono text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </div>
          <textarea
            rows={4}
            value={newJson}
            onChange={(e) => {
              setNewJson(e.target.value);
              validateJsonText(e.target.value);
            }}
            className="w-full bg-neutral-50 border-b border-neutral-300 p-3 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
          />
          {jsonError && <p className="text-xs text-neutral-950 font-medium">{jsonError}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={encryptNew}
                  onChange={(e) => setEncryptNew(e.target.checked)}
                />
                Encrypt payload (AES-256-GCM)
              </label>
              {encryptNew && (
                <input
                  type="password"
                  placeholder="Encryption key (never sent to Telegram)"
                  value={encryptionKey}
                  onChange={(e) => setEncryptionKey(e.target.value)}
                  required
                  className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
                />
              )}
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Store Record
            </button>
          </div>
        </form>
      </section>

      {/* Records List + Inspector Split */}
      <section className="pt-8 border-t border-neutral-200 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-neutral-950 tabular-nums">
              Records ({total})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Collection filter"
                value={collectionFilter}
                onChange={(e) => setCollectionFilter(e.target.value)}
                className="bg-neutral-50 border-b border-neutral-300 px-2.5 py-1.5 text-xs font-mono w-36 focus:outline-none focus:border-neutral-950"
              />
              <input
                type="search"
                placeholder="Search ID or JSON..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-neutral-50 border-b border-neutral-300 px-2.5 py-1.5 text-xs w-44 focus:outline-none focus:border-neutral-950"
              />
            </div>
          </div>

          {records.length === 0 ? (
            <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
              No active records found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                    <th className="py-2 pr-3">Record ID</th>
                    <th className="py-2 px-3">Collection</th>
                    <th className="py-2 px-3 text-right">Ver</th>
                    <th className="py-2 px-3">Updated</th>
                    <th className="py-2 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {records.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => void selectRecord(r)}
                      className={`cursor-pointer ${
                        selectedRecord?.id === r.id ? 'bg-neutral-100/80' : 'hover:bg-neutral-50'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-mono text-xs text-neutral-950">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate max-w-[140px]">{r.id}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyId(r.id);
                            }}
                            title="Copy record ID"
                            className="text-neutral-500 hover:text-neutral-950"
                          >
                            {copiedId === r.id ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-neutral-700">{r.collection}</td>
                      <td className="py-2.5 px-3 font-mono text-xs text-right tabular-nums">
                        v{r.currentVersion}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-neutral-600 tabular-nums whitespace-nowrap">
                        {formatTimestamp(r.updatedAt)}
                      </td>
                      <td
                        className="py-2.5 pl-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => void handleDeleteRecord(r)}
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

        {/* Record Detail & Version History */}
        <div className="lg:col-span-5 lg:border-l lg:border-neutral-200 lg:pl-7 space-y-5">
          {!selectedRecord ? (
            <p className="text-sm text-neutral-500 py-2">
              Select a record row to inspect JSON, edit, or restore versions.
            </p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-neutral-200 pb-3">
                <div>
                  <div className="font-mono text-xs font-semibold text-neutral-950">
                    {selectedRecord.id}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500 font-mono">
                    {selectedRecord.projectId} · {selectedRecord.collection} · v{selectedRecord.currentVersion}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setViewMode('formatted')}
                    className={`pb-1 text-xs font-medium border-b-2 ${
                      viewMode === 'formatted'
                        ? 'border-neutral-950 text-neutral-950'
                        : 'border-transparent text-neutral-500 hover:text-neutral-950'
                    }`}
                  >
                    Formatted
                  </button>
                  <button
                    onClick={() => setViewMode('raw')}
                    className={`pb-1 text-xs font-medium border-b-2 ${
                      viewMode === 'raw'
                        ? 'border-neutral-950 text-neutral-950'
                        : 'border-transparent text-neutral-500 hover:text-neutral-950'
                    }`}
                  >
                    Raw
                  </button>
                </div>
              </div>

              {viewMode === 'raw' ? (
                <pre className="p-3 bg-neutral-50 font-mono text-xs overflow-x-auto">
                  {JSON.stringify(selectedRecord, null, 2)}
                </pre>
              ) : (
                <div className="space-y-3">
                  <textarea
                    rows={8}
                    value={editJson}
                    onChange={(e) => {
                      setEditJson(e.target.value);
                      validateJsonText(e.target.value);
                    }}
                    className="w-full bg-neutral-50 border-b border-neutral-300 p-3 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-neutral-500">
                      Msg #{selectedRecord.telegramMessageId ?? '—'}
                    </span>
                    <button
                      onClick={() => void handleUpdateSelected()}
                      className="px-3 py-1.5 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
                    >
                      Save as v{selectedRecord.currentVersion + 1}
                    </button>
                  </div>
                </div>
              )}

              <div className="border-t border-neutral-200 pt-4 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-950">
                  <History className="w-3.5 h-3.5" />
                  Version History ({versions.length})
                </div>
                <div className="divide-y divide-neutral-200 max-h-48 overflow-y-auto">
                  {versions.map((v) => (
                    <div key={v.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="font-mono">
                        <span className="font-semibold text-neutral-950">v{v.version}</span>
                        <span className="text-neutral-500 ml-2">{formatTimestamp(v.createdAt)}</span>
                      </div>
                      {v.version !== selectedRecord.currentVersion && (
                        <button
                          onClick={() => void handleRestoreVersion(v.version)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
