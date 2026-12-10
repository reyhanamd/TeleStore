'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { OperationalSettings } from '@telestore/shared';
import { apiFetch } from './api-client';

export function SettingsSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [settings, setSettings] = useState<OperationalSettings | null>(null);
  const [mimeInput, setMimeInput] = useState('*/*');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<OperationalSettings>('/v1/admin/settings', token);
      setSettings(res);
      setMimeInput(res.allowedMimeTypes.join(', '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<OperationalSettings>('/v1/admin/settings', token)
      .then((res) => {
        if (!cancelled) {
          setSettings(res);
          setMimeInput(res.allowedMimeTypes.join(', '));
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load settings');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    setSavedNotice(null);
    try {
      const allowedMimeTypes = mimeInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await apiFetch<OperationalSettings>('/v1/admin/settings', token, {
        method: 'PATCH',
        body: {
          ...settings,
          allowedMimeTypes: allowedMimeTypes.length > 0 ? allowedMimeTypes : ['*/*'],
        },
      });
      setSettings(updated);
      setSavedNotice('Operational settings validated and persisted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    }
  }

  if (!settings) {
    return <div className="h-48 bg-neutral-50 animate-pulse" />;
  }

  return (
    <div className="space-y-8">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}
      {savedNotice && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-xs font-mono text-neutral-950">
          {savedNotice}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="pb-4 border-b border-neutral-200">
          <h2 className="font-display text-sm font-semibold text-neutral-950">
            Operational Quotas &amp; Runtime Preferences
          </h2>
          <p className="text-xs text-neutral-600 mt-1">
            Changes are validated server-side before saving. Telegram API credentials and encryption keys remain strictly in server environment variables.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5 text-sm">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Max Record Payload (bytes)</span>
            <input
              type="number"
              min={1024}
              max={16777216}
              value={settings.maxRecordBytes}
              onChange={(e) => setSettings({ ...settings, maxRecordBytes: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Max File Upload (bytes)</span>
            <input
              type="number"
              min={1024}
              max={2147483648}
              value={settings.maxUploadBytes}
              onChange={(e) => setSettings({ ...settings, maxUploadBytes: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Chunk Size (bytes)</span>
            <input
              type="number"
              min={1024}
              max={52428800}
              value={settings.fileChunkBytes}
              onChange={(e) => setSettings({ ...settings, fileChunkBytes: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Max Concurrent Chunk Transfers</span>
            <input
              type="number"
              min={1}
              max={10}
              value={settings.maxConcurrentUploads}
              onChange={(e) => setSettings({ ...settings, maxConcurrentUploads: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">API Rate Limit (requests / window)</span>
            <input
              type="number"
              min={1}
              max={100000}
              value={settings.rateLimitMax}
              onChange={(e) => setSettings({ ...settings, rateLimitMax: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Rate Limit Window (ms)</span>
            <input
              type="number"
              min={1000}
              max={3600000}
              value={settings.rateLimitWindowMs}
              onChange={(e) => setSettings({ ...settings, rateLimitWindowMs: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Sync Interval (seconds)</span>
            <input
              type="number"
              min={10}
              max={86400}
              value={settings.syncIntervalSeconds}
              onChange={(e) => setSettings({ ...settings, syncIntervalSeconds: Number(e.target.value) })}
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs tabular-nums text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
            />
          </label>
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-neutral-700">Logging Level</span>
            <select
              value={settings.logLevel}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  logLevel: e.target.value as OperationalSettings['logLevel'],
                })
              }
              className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
            >
              <option value="trace">trace</option>
              <option value="debug">debug</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
              <option value="fatal">fatal</option>
            </select>
          </label>
        </div>

        <label className="space-y-1.5 block max-w-2xl">
          <span className="text-xs font-medium text-neutral-700">
            Allowed File MIME Types (comma-separated, use */* for any)
          </span>
          <input
            type="text"
            value={mimeInput}
            onChange={(e) => setMimeInput(e.target.value)}
            className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
          />
        </label>

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-t border-neutral-200">
          <label className="inline-flex items-center gap-2 text-xs text-neutral-800 cursor-pointer pt-2 sm:pt-0">
            <input
              type="checkbox"
              checked={settings.backupIncludeFiles}
              onChange={(e) => setSettings({ ...settings, backupIncludeFiles: e.target.checked })}
            />
            Include unencrypted file binaries inside ZIP backups
          </label>

          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 self-start sm:self-auto"
          >
            Save Configuration
          </button>
        </div>
      </form>
    </div>
  );
}
