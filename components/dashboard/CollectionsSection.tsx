'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Collection, Project } from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';
import type { NavSectionId } from './types';

export function CollectionsSection({
  token,
  refreshSignal,
  onSelectCollection,
}: {
  token: string;
  refreshSignal: number;
  onSelectCollection: (projectId: string, collectionName: string, targetTab: NavSectionId) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [filterProject, setFilterProject] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newProjectId, setNewProjectId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [projs, cols] = await Promise.all([
        apiFetch<Project[]>('/v1/projects', token),
        apiFetch<Collection[]>(
          `/v1/collections${filterProject ? `?projectId=${encodeURIComponent(filterProject)}` : ''}`,
          token
        ),
      ]);
      setProjects(projs);
      setCollections(cols);
      if (!newProjectId && projs.length > 0) {
        setNewProjectId(projs[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load collections');
    } finally {
      setLoading(false);
    }
  }, [token, filterProject, newProjectId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<Project[]>('/v1/projects', token),
      apiFetch<Collection[]>(
        `/v1/collections${filterProject ? `?projectId=${encodeURIComponent(filterProject)}` : ''}`,
        token
      ),
    ])
      .then(([projs, cols]) => {
        if (cancelled) return;
        setProjects(projs);
        setCollections(cols);
        setNewProjectId((prev) => (!prev && projs.length > 0 ? projs[0].id : prev));
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load collections');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, filterProject, refreshSignal]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjectId || !newName.trim()) return;
    setError(null);
    try {
      await apiFetch('/v1/collections', token, {
        method: 'POST',
        body: {
          projectId: newProjectId,
          name: newName.trim(),
          description: newDesc.trim(),
        },
      });
      setNewName('');
      setNewDesc('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create collection');
    }
  }

  async function handleRename(col: Collection) {
    if (!renameValue.trim() || renameValue.trim() === col.name) {
      setRenamingKey(null);
      return;
    }
    setError(null);
    try {
      await apiFetch(`/v1/collections/${encodeURIComponent(col.name)}`, token, {
        method: 'PATCH',
        body: { projectId: col.projectId, newName: renameValue.trim() },
      });
      setRenamingKey(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename collection');
    }
  }

  async function handleDelete(col: Collection) {
    setError(null);
    try {
      await apiFetch(
        `/v1/collections/${encodeURIComponent(col.name)}?projectId=${encodeURIComponent(col.projectId)}`,
        token,
        { method: 'DELETE' }
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete collection');
    }
  }

  const visible = collections.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return c.name.toLowerCase().includes(q) || c.projectId.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-neutral-950">Create Collection</h2>
        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            value={newProjectId}
            onChange={(e) => setNewProjectId(e.target.value)}
            required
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
            placeholder="Collection Name (e.g. articles)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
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
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Collection
          </button>
        </form>
      </section>

      <section className="pt-8 border-t border-neutral-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-neutral-950">Collections</h2>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={filterProject}
              onChange={(e) => setFilterProject(e.target.value)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
            >
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="Filter collections..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </div>
        </div>

        {loading && collections.length === 0 ? (
          <div className="h-32 bg-neutral-50 animate-pulse" />
        ) : visible.length === 0 ? (
          <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
            No collections match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                  <th className="py-2.5 pr-4">Collection</th>
                  <th className="py-2.5 px-4">Project</th>
                  <th className="py-2.5 px-4 text-right">Records</th>
                  <th className="py-2.5 px-4">Updated</th>
                  <th className="py-2.5 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {visible.map((c) => {
                  const key = `${c.projectId}:${c.name}`;
                  const isRenaming = renamingKey === key;
                  return (
                    <tr key={c.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 pr-4 font-mono text-xs text-neutral-950">
                        {isRenaming ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="border-b border-neutral-950 bg-transparent px-1 py-1 text-xs font-mono focus:outline-none"
                            />
                            <button
                              onClick={() => void handleRename(c)}
                              className="px-2.5 py-1 text-xs bg-neutral-950 text-white"
                            >
                              Save
                            </button>
                            <button
                              onClick={() => setRenamingKey(null)}
                              className="text-xs text-neutral-600 underline underline-offset-4"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div>
                            <div className="font-semibold">{c.name}</div>
                            {c.description && (
                              <div className="font-sans text-xs text-neutral-500">{c.description}</div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-neutral-700">{c.projectId}</td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">
                        {c.recordCount ?? 0}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-neutral-600 tabular-nums">
                        {formatTimestamp(c.updatedAt)}
                      </td>
                      <td className="py-3 pl-4 text-right space-x-3 whitespace-nowrap">
                        <button
                          onClick={() => onSelectCollection(c.projectId, c.name, 'records')}
                          className="text-xs font-medium text-neutral-950 underline underline-offset-4"
                        >
                          Open Records
                        </button>
                        <button
                          onClick={() => {
                            setRenamingKey(key);
                            setRenameValue(c.name);
                          }}
                          className="text-xs font-medium text-neutral-700 hover:text-neutral-950 underline underline-offset-4"
                        >
                          Rename
                        </button>
                        <button
                          onClick={() => void handleDelete(c)}
                          className="text-xs font-medium text-neutral-700 hover:text-neutral-950 underline underline-offset-4"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
