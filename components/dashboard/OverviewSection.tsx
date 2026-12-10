'use client';

import React, { useEffect, useState, useCallback } from 'react';
import type { AuditLogEntry, SyncState, TelegramStatus } from '@telestore/shared';
import { apiFetch, formatBytes, formatTimestamp } from './api-client';
import type { NavSectionId } from './types';

interface OverviewPayload {
  telegram: TelegramStatus;
  storage: {
    databasePath: string;
    databaseSizeBytes: number;
    schemaVersion: number;
    integrityOk: boolean;
    integrityResult: string;
    usage: {
      totalProjects: number;
      totalCollections: number;
      totalRecords: number;
      totalFiles: number;
      pendingOperations: number;
      failedOperations: number;
      totalBytesStored: number;
    };
    syncState: SyncState;
  };
  lastVerifiedBackup: {
    backupId: string;
    filename: string;
    bytes: number;
    createdAt: string;
  } | null;
  recentActivity: AuditLogEntry[];
}

export function OverviewSection({
  token,
  onNavigate,
  refreshSignal,
}: {
  token: string;
  onNavigate: (tab: NavSectionId) => void;
  refreshSignal: number;
}) {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<OverviewPayload>('/v1/admin/overview', token);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<OverviewPayload>('/v1/admin/overview', token)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load overview');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  if (loading && !data) {
    return (
      <div className="space-y-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 border-y border-neutral-200 py-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 bg-neutral-50 animate-pulse" />
          ))}
        </div>
        <div className="h-56 bg-neutral-50 animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="border-l-2 border-neutral-950 bg-neutral-50 px-5 py-4">
        <p className="text-sm font-medium text-neutral-950">Unable to load system overview</p>
        <p className="mt-1 text-sm text-neutral-600">{error ?? 'No response from server'}</p>
        <button
          onClick={() => void load()}
          className="mt-4 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
        >
          Retry
        </button>
      </div>
    );
  }

  const { telegram, storage, lastVerifiedBackup, recentActivity } = data;
  const u = storage.usage;

  return (
    <div className="space-y-10">
      {/* Infrastructure Readiness Notice when Telegram MTProto isn't configured yet */}
      {!telegram.configured && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50/80 px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-neutral-950">
              Telegram MTProto Storage Requires Setup
            </h2>
            <p className="mt-1 text-sm text-neutral-700 max-w-3xl">
              Local SQLite index is operational (integrity: {storage.integrityResult}), while remote Telegram channel writes are waiting for:{' '}
              <span className="font-mono text-xs">{telegram.missingRequirements.join(', ')}</span>.
            </p>
          </div>
          <button
            onClick={() => onNavigate('telegram')}
            className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            Configure Telegram
          </button>
        </div>
      )}

      {/* Primary Metrics Strip */}
      <section>
        <h2 className="font-display text-sm font-semibold text-neutral-950 mb-4">
          Platform Summary
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-neutral-200 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200">
          <div className="py-5 pr-6">
            <div className="text-xs text-neutral-500">Active Projects</div>
            <div className="mt-2 font-mono text-2xl font-semibold text-neutral-950 tabular-nums">
              {u.totalProjects}
            </div>
            <div className="mt-1 text-xs text-neutral-500 tabular-nums">
              {u.totalCollections} collections
            </div>
          </div>
          <div className="py-5 lg:px-6">
            <div className="text-xs text-neutral-500">Active Records</div>
            <div className="mt-2 font-mono text-2xl font-semibold text-neutral-950 tabular-nums">
              {u.totalRecords}
            </div>
            <div className="mt-1 text-xs text-neutral-500 tabular-nums">
              Index schema v{storage.schemaVersion}
            </div>
          </div>
          <div className="py-5 lg:px-6">
            <div className="text-xs text-neutral-500">Stored Files</div>
            <div className="mt-2 font-mono text-2xl font-semibold text-neutral-950 tabular-nums">
              {u.totalFiles}
            </div>
            <div className="mt-1 text-xs text-neutral-500 font-mono tabular-nums">
              {formatBytes(u.totalBytesStored)} total
            </div>
          </div>
          <div className="py-5 lg:pl-6">
            <div className="text-xs text-neutral-500">Operations Journal</div>
            <div className="mt-2 font-mono text-2xl font-semibold text-neutral-950 tabular-nums">
              {u.pendingOperations}
            </div>
            <div className="mt-1 text-xs text-neutral-500 tabular-nums">
              pending · {u.failedOperations} failed
            </div>
          </div>
        </div>
      </section>

      {/* Subsystems Health Table */}
      <section>
        <h2 className="font-display text-sm font-semibold text-neutral-950 mb-3">
          Subsystem Status
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                <th className="py-2.5 pr-4">Subsystem</th>
                <th className="py-2.5 px-4">State</th>
                <th className="py-2.5 px-4">Details</th>
                <th className="py-2.5 pl-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              <tr className="hover:bg-neutral-50/70">
                <td className="py-3 pr-4 font-medium text-neutral-950">Telegram MTProto</td>
                <td className="py-3 px-4 font-mono text-xs">
                  {telegram.connected ? 'CONNECTED' : telegram.configured ? 'DISCONNECTED' : 'UNCONFIGURED'}
                </td>
                <td className="py-3 px-4 text-neutral-600 text-xs font-mono">
                  {telegram.channelTitle || telegram.channelId || 'No channel configured'}
                </td>
                <td className="py-3 pl-4 text-right">
                  <button
                    onClick={() => onNavigate('telegram')}
                    className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                  >
                    Inspect
                  </button>
                </td>
              </tr>
              <tr className="hover:bg-neutral-50/70">
                <td className="py-3 pr-4 font-medium text-neutral-950">SQLite Local Index</td>
                <td className="py-3 px-4 font-mono text-xs">
                  {storage.integrityOk ? 'HEALTHY' : 'DEGRADED'}
                </td>
                <td className="py-3 px-4 text-neutral-600 text-xs font-mono tabular-nums">
                  {storage.databasePath} · {formatBytes(storage.databaseSizeBytes)} · check: {storage.integrityResult}
                </td>
                <td className="py-3 pl-4 text-right">
                  <button
                    onClick={() => onNavigate('sync')}
                    className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                  >
                    Rebuild / Sync
                  </button>
                </td>
              </tr>
              <tr className="hover:bg-neutral-50/70">
                <td className="py-3 pr-4 font-medium text-neutral-950">Synchronization Engine</td>
                <td className="py-3 px-4 font-mono text-xs uppercase">{storage.syncState.status}</td>
                <td className="py-3 px-4 text-neutral-600 text-xs font-mono tabular-nums">
                  Last sync: {formatTimestamp(storage.syncState.lastSyncAt)} · Checkpoint msg #{storage.syncState.lastSyncedMessageId}
                </td>
                <td className="py-3 pl-4 text-right">
                  <button
                    onClick={() => onNavigate('sync')}
                    className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                  >
                    Manage
                  </button>
                </td>
              </tr>
              <tr className="hover:bg-neutral-50/70">
                <td className="py-3 pr-4 font-medium text-neutral-950">Independent Backups</td>
                <td className="py-3 px-4 font-mono text-xs">
                  {lastVerifiedBackup ? 'VERIFIED' : 'NONE YET'}
                </td>
                <td className="py-3 px-4 text-neutral-600 text-xs font-mono tabular-nums">
                  {lastVerifiedBackup
                    ? `${lastVerifiedBackup.filename} (${formatBytes(lastVerifiedBackup.bytes)}) · ${formatTimestamp(lastVerifiedBackup.createdAt)}`
                    : 'No verified backup archive created'}
                </td>
                <td className="py-3 pl-4 text-right">
                  <button
                    onClick={() => onNavigate('backups')}
                    className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                  >
                    Backups
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent System Activity */}
      <section>
        <h2 className="font-display text-sm font-semibold text-neutral-950 mb-3">
          Recent System Activity
        </h2>
        {recentActivity.length === 0 ? (
          <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
            No audit events recorded yet. Create a project or configure Telegram to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                  <th className="py-2.5 pr-4">Timestamp</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Target</th>
                  <th className="py-2.5 pl-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {recentActivity.map((log) => (
                  <tr key={log.id} className="hover:bg-neutral-50/70">
                    <td className="py-2.5 pr-4 font-mono text-xs text-neutral-600 tabular-nums whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-800">{log.actor}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-950">{log.action}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-700">
                      {log.targetType}
                      {log.targetId ? ` / ${log.targetId}` : ''}
                    </td>
                    <td className="py-2.5 pl-4 text-xs text-neutral-600 truncate max-w-xs">
                      {log.details || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
