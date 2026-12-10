'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, CheckCircle2, Download, RotateCcw } from 'lucide-react';
import type { BackupVerificationReport, RestoreReport, SnapshotEntry } from '@telestore/shared';
import { apiFetch, formatBytes, formatTimestamp } from './api-client';

interface BackupEntry {
  backupId: string;
  filename: string;
  bytes: number;
  createdAt: string;
}

export function BackupsSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);
  const [verification, setVerification] = useState<BackupVerificationReport | null>(null);
  const [restoreReport, setRestoreReport] = useState<RestoreReport | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [restoreMode, setRestoreMode] = useState<'new_project' | 'missing_only' | 'overwrite_project'>('missing_only');
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ backups: BackupEntry[]; snapshots: SnapshotEntry[] }>(
        '/v1/admin/backup',
        token
      );
      setBackups(res.backups);
      setSnapshots(res.snapshots);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load backups');
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ backups: BackupEntry[]; snapshots: SnapshotEntry[] }>('/v1/admin/backup', token)
      .then((res) => {
        if (!cancelled) {
          setBackups(res.backups);
          setSnapshots(res.snapshots);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load backups');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  async function handleCreateBackup() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ verification: BackupVerificationReport }>('/v1/admin/backup', token, {
        method: 'POST',
        body: { action: 'create' },
      });
      setVerification(res.verification);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup creation failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(backupId: string) {
    setBusy(true);
    setError(null);
    try {
      const report = await apiFetch<BackupVerificationReport>('/v1/admin/backup', token, {
        method: 'POST',
        body: { action: 'verify', backupId },
      });
      setVerification(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(backup: BackupEntry) {
    setError(null);
    try {
      const res = await fetch(`/v1/admin/backup/${encodeURIComponent(backup.backupId)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to download backup archive');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backup.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  }

  async function handleRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!restoreTarget) return;
    setBusy(true);
    setError(null);
    try {
      const report = await apiFetch<RestoreReport>('/v1/admin/backup', token, {
        method: 'POST',
        body: {
          action: 'restore',
          backupId: restoreTarget,
          mode: restoreMode,
          confirmOverwrite,
        },
      });
      setRestoreReport(report);
      setRestoreTarget(null);
      setConfirmOverwrite(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-950">
            Independent Backup Archives
          </h2>
          <p className="text-xs text-neutral-600 mt-1 max-w-2xl">
            Exports structured JSON, JSONL collections, file manifests, unencrypted file binaries, and SHA-256 verification sums into an independent ZIP archive. Never rely solely on Telegram.
          </p>
        </div>
        <button
          onClick={() => void handleCreateBackup()}
          disabled={busy}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Archive className="w-3.5 h-3.5" />
          {busy ? 'Creating & Verifying...' : 'Create Verified Backup'}
        </button>
      </section>

      {verification && (
        <section className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3.5 text-xs font-mono space-y-1">
          <div className="font-semibold text-neutral-950">
            Verification Report · {verification.backupId} · {verification.verified ? 'VERIFIED' : 'FAILED'}
          </div>
          <div>
            Checksums: {verification.validChecksums}/{verification.checkedFiles} · Records: {verification.actualRecords}/{verification.expectedRecords}
          </div>
          {verification.errors.length > 0 && (
            <div className="text-neutral-950">{verification.errors.join('; ')}</div>
          )}
        </section>
      )}

      {restoreReport && (
        <section className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3.5 text-xs font-mono space-y-1">
          <div className="font-semibold text-neutral-950">
            Restore Completed · {restoreReport.backupId} ({restoreReport.mode})
          </div>
          <div>
            Projects: {restoreReport.restoredProjects} · Collections: {restoreReport.restoredCollections} · Records: {restoreReport.restoredRecords} · Versions: {restoreReport.restoredVersions} · Skipped conflicts: {restoreReport.skippedConflicts}
          </div>
        </section>
      )}

      {/* Backups List */}
      <section className="pt-8 border-t border-neutral-200 space-y-3">
        <h3 className="font-display text-sm font-semibold text-neutral-950">Available Archives</h3>
        {backups.length === 0 ? (
          <div className="border-y border-neutral-200 py-8 text-sm text-neutral-500">
            No backup archives generated yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                  <th className="py-2.5 pr-4">Backup ID</th>
                  <th className="py-2.5 px-4 text-right">Archive Size</th>
                  <th className="py-2.5 px-4">Created</th>
                  <th className="py-2.5 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {backups.map((b) => (
                  <tr key={b.backupId} className="hover:bg-neutral-50/70">
                    <td className="py-2.5 pr-4 font-mono text-xs text-neutral-950">{b.backupId}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-right tabular-nums">
                      {formatBytes(b.bytes)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-neutral-600 tabular-nums">
                      {formatTimestamp(b.createdAt)}
                    </td>
                    <td className="py-2.5 pl-4 text-right space-x-3 whitespace-nowrap">
                      <button
                        onClick={() => void handleVerify(b.backupId)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Verify
                      </button>
                      <button
                        onClick={() => void handleDownload(b)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4"
                      >
                        <Download className="w-3 h-3" />
                        Download ZIP
                      </button>
                      <button
                        onClick={() => setRestoreTarget(b.backupId)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {restoreTarget && (
        <form onSubmit={handleRestore} className="pt-8 border-t-2 border-neutral-950 space-y-5">
          <h4 className="font-display text-sm font-semibold text-neutral-950">
            Restore Backup · {restoreTarget}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 border-y border-neutral-200 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 text-xs">
            <label className="py-4 sm:pr-5 cursor-pointer flex items-start gap-2.5">
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === 'missing_only'}
                onChange={() => setRestoreMode('missing_only')}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-neutral-950">Restore Missing Records</div>
                <div className="text-neutral-500 mt-0.5">Skips conflicting existing record IDs.</div>
              </div>
            </label>
            <label className="py-4 sm:px-5 cursor-pointer flex items-start gap-2.5">
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === 'new_project'}
                onChange={() => setRestoreMode('new_project')}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-neutral-950">Restore Into New Project</div>
                <div className="text-neutral-500 mt-0.5">Clones into a fresh project ID if one exists.</div>
              </div>
            </label>
            <label className="py-4 sm:pl-5 cursor-pointer flex items-start gap-2.5">
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === 'overwrite_project'}
                onChange={() => setRestoreMode('overwrite_project')}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-neutral-950">Overwrite Existing Project</div>
                <div className="text-neutral-500 mt-0.5">Requires explicit confirmation below.</div>
              </div>
            </label>
          </div>
          {restoreMode === 'overwrite_project' && (
            <label className="inline-flex items-center gap-2 text-xs text-neutral-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmOverwrite}
                onChange={(e) => setConfirmOverwrite(e.target.checked)}
                required
              />
              I confirm overwriting matching projects and records from this backup archive.
            </label>
          )}
          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800"
            >
              Execute Safe Restore
            </button>
            <button
              type="button"
              onClick={() => setRestoreTarget(null)}
              className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Encryption Key Backup Warning */}
      <section className="pt-8 border-t border-neutral-200 text-xs text-neutral-700 space-y-1.5">
        <div className="font-semibold text-neutral-950">
          Encryption Key Backup Policy (AES-256-GCM)
        </div>
        <p className="max-w-3xl leading-relaxed">
          Record and file encryption keys are never stored alongside encrypted envelopes in Telegram. Back up your{' '}
          <code className="font-mono bg-neutral-100 px-1">TELEGRAM_SESSION_ENCRYPTION_KEY</code> and per-project data encryption keys in an offline password manager. Losing an encryption key makes the associated encrypted records or files permanently unrecoverable.
        </p>
        {snapshots.length > 0 && (
          <div className="pt-2 font-mono text-neutral-500">
            Latest Snapshot: {snapshots[0].id} · {snapshots[0].recordCount} records · {formatTimestamp(snapshots[0].createdAt)}
          </div>
        )}
      </section>
    </div>
  );
}
