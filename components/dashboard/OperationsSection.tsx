'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { OperationEntry, OperationStatus } from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';

export function OperationsSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [operations, setOperations] = useState<OperationEntry[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{ items: OperationEntry[] }>(`/v1/admin/operations${qs}`, token);
      setOperations(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load operations journal');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter]);

  useEffect(() => {
    let cancelled = false;
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    apiFetch<{ items: OperationEntry[] }>(`/v1/admin/operations${qs}`, token)
      .then((res) => {
        if (!cancelled) {
          setOperations(res.items);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load operations journal');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, statusFilter, refreshSignal]);

  async function handleRetry(op: OperationEntry) {
    setError(null);
    try {
      await apiFetch(`/v1/admin/operations/${encodeURIComponent(op.id)}`, token, {
        method: 'POST',
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    }
  }

  const statuses: Array<OperationStatus | ''> = [
    '',
    'pending',
    'uploading',
    'telegram_confirmed',
    'reconciliation_required',
    'completed',
    'failed',
  ];

  return (
    <div className="space-y-8">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-neutral-200">
        <h2 className="font-display text-sm font-semibold text-neutral-950">
          Operations Journal
        </h2>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-neutral-50 border-b border-neutral-300 px-3 py-1.5 text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
        >
          {statuses.map((s) => (
            <option key={s || 'all'} value={s}>
              {s === '' ? 'All Statuses' : s}
            </option>
          ))}
        </select>
      </div>

      {loading && operations.length === 0 ? (
        <div className="h-40 bg-neutral-50 animate-pulse" />
      ) : operations.length === 0 ? (
        <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
          No operations recorded for the selected status.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                <th className="py-2.5 pr-4">Operation ID</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Project</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Retries</th>
                <th className="py-2.5 px-4">Updated</th>
                <th className="py-2.5 px-4">Error / Idempotency</th>
                <th className="py-2.5 pl-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {operations.map((op) => {
                const canRetry =
                  (op.status === 'failed' && op.retryable) ||
                  op.status === 'reconciliation_required' ||
                  op.status === 'telegram_confirmed';
                return (
                  <tr key={op.id} className="hover:bg-neutral-50/70">
                    <td className="py-2.5 pr-4 font-mono text-xs text-neutral-950">{op.id}</td>
                    <td className="py-2.5 px-4 font-mono text-xs">{op.operationType}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-700">
                      {op.projectId || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs uppercase">{op.status}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                      {op.retryCount}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-600 tabular-nums whitespace-nowrap">
                      {formatTimestamp(op.updatedAt)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-neutral-600 max-w-xs truncate">
                      {op.errorMessage || (op.idempotencyKey ? `key: ${op.idempotencyKey}` : '—')}
                    </td>
                    <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                      {canRetry ? (
                        <button
                          onClick={() => void handleRetry(op)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Retry
                        </button>
                      ) : (
                        <span className="text-xs text-neutral-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
