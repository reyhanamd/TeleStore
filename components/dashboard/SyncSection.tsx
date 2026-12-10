'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { SyncState } from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';

interface SyncResult {
  mode: string;
  processed: number;
  applied: number;
  malformedErrors: string[];
  reconciledOperations: number;
  syncState: SyncState;
}

export function SyncSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [state, setState] = useState<SyncState | null>(null);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [busyMode, setBusyMode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SyncState>('/v1/admin/sync/status', token);
      setState(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sync state');
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<SyncState>('/v1/admin/sync/status', token)
      .then((res) => {
        if (!cancelled) {
          setState(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load sync state');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  async function runMode(mode: 'incremental' | 'full_reconciliation' | 'complete_rebuild') {
    setBusyMode(mode);
    setError(null);
    try {
      const endpoint = mode === 'complete_rebuild' ? '/v1/admin/index/rebuild' : '/v1/admin/sync/status';
      const res = await apiFetch<SyncResult>(endpoint, token, {
        method: 'POST',
        body: { mode },
      });
      setLastResult(res);
      setState(res.syncState);
      setConfirmRebuild(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synchronization failed');
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      {state && (
        <section>
          <h2 className="font-display text-sm font-semibold text-neutral-950 mb-4">
            Synchronization Checkpoint
          </h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-neutral-200 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200">
            <div className="py-5 pr-6">
              <div className="text-xs text-neutral-500">Sync Status</div>
              <div className="mt-2 font-mono text-lg font-semibold uppercase">{state.status}</div>
              <div className="mt-1 text-xs text-neutral-500 font-mono">
                {state.lastSyncMode ?? 'no runs yet'}
              </div>
            </div>
            <div className="py-5 lg:px-6">
              <div className="text-xs text-neutral-500">Checkpoint Message ID</div>
              <div className="mt-2 font-mono text-lg font-semibold tabular-nums">
                #{state.lastSyncedMessageId}
              </div>
              <div className="mt-1 text-xs text-neutral-500 font-mono tabular-nums">
                {formatTimestamp(state.lastSyncAt)}
              </div>
            </div>
            <div className="py-5 lg:px-6">
              <div className="text-xs text-neutral-500">Processed / Malformed</div>
              <div className="mt-2 font-mono text-lg font-semibold tabular-nums">
                {state.processedMessages} / {state.malformedMessages}
              </div>
              <div className="mt-1 text-xs text-neutral-500 tabular-nums">
                {state.failedMessages} failed
              </div>
            </div>
            <div className="py-5 lg:pl-6">
              <div className="text-xs text-neutral-500">Pending Reconciliation</div>
              <div className="mt-2 font-mono text-lg font-semibold tabular-nums">
                {state.pendingReconciliation}
              </div>
              <div className="mt-1 text-xs text-neutral-500">incomplete journal ops</div>
            </div>
          </div>
        </section>
      )}

      {/* Sync Controls */}
      <section className="space-y-4">
        <h2 className="font-display text-sm font-semibold text-neutral-950">
          Synchronization Modes
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 border-y border-neutral-200 divide-y md:divide-y-0 md:divide-x divide-neutral-200">
          <div className="py-5 md:pr-6 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-950">Incremental Sync</h3>
              <p className="mt-1 text-xs text-neutral-600">
                Fetch only messages posted after the saved checkpoint and advance transactionally.
              </p>
            </div>
            <button
              onClick={() => void runMode('incremental')}
              disabled={busyMode !== null}
              className="inline-flex items-center justify-center gap-2 self-start px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {busyMode === 'incremental' ? 'Syncing...' : 'Run Incremental Sync'}
            </button>
          </div>

          <div className="py-5 md:px-6 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-950">Full Reconciliation</h3>
              <p className="mt-1 text-xs text-neutral-600">
                Scan full channel history, detect missing index entries, and reconcile pending operations.
              </p>
            </div>
            <button
              onClick={() => void runMode('full_reconciliation')}
              disabled={busyMode !== null}
              className="self-start text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 disabled:opacity-50"
            >
              {busyMode === 'full_reconciliation' ? 'Reconciling...' : 'Run Full Reconciliation'}
            </button>
          </div>

          <div className="py-5 md:pl-6 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-950">Complete Index Rebuild</h3>
              <p className="mt-1 text-xs text-neutral-600">
                Construct a fresh SQLite index in a temporary file, verify integrity, and swap atomically.
              </p>
            </div>
            {confirmRebuild ? (
              <div className="flex items-center gap-4">
                <button
                  onClick={() => void runMode('complete_rebuild')}
                  disabled={busyMode !== null}
                  className="px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800"
                >
                  Confirm Rebuild
                </button>
                <button
                  onClick={() => setConfirmRebuild(false)}
                  className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmRebuild(true)}
                disabled={busyMode !== null}
                className="self-start text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600"
              >
                Rebuild SQLite Index
              </button>
            )}
          </div>
        </div>
      </section>

      {lastResult && (
        <section className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3.5 space-y-2 text-xs font-mono">
          <div className="font-semibold text-neutral-950">
            Last Run Report ({lastResult.mode})
          </div>
          <div>
            Processed: {lastResult.processed} · Applied: {lastResult.applied} · Reconciled ops: {lastResult.reconciledOperations} · Malformed: {lastResult.malformedErrors.length}
          </div>
          {lastResult.malformedErrors.length > 0 && (
            <ul className="mt-2 list-disc list-inside text-neutral-800 space-y-1">
              {lastResult.malformedErrors.map((e, idx) => (
                <li key={idx}>{e}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
