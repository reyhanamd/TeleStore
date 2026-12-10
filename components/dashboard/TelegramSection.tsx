'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw } from 'lucide-react';
import type {
  TelegramChannelOption,
  TelegramConfigSummary,
  TelegramStatus,
} from '@telestore/shared';
import { apiFetch, formatTimestamp } from './api-client';

type AuthStep = 'idle' | 'code_required' | 'password_required';

function generateClientEncryptionKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function TelegramSection({
  token,
  refreshSignal,
}: {
  token: string;
  refreshSignal: number;
}) {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [config, setConfig] = useState<TelegramConfigSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Paste credentials form state
  const [apiIdInput, setApiIdInput] = useState('');
  const [apiHashInput, setApiHashInput] = useState('');
  const [channelIdInput, setChannelIdInput] = useState('');
  const [encryptionKeyInput, setEncryptionKeyInput] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Channel discovery state
  const [channels, setChannels] = useState<TelegramChannelOption[] | null>(null);
  const [loadingChannels, setLoadingChannels] = useState(false);

  // Interactive browser MTProto login state
  const [authTab, setAuthTab] = useState<'phone' | 'session'>('phone');
  const [authStep, setAuthStep] = useState<AuthStep>('idle');
  const [authSessionId, setAuthSessionId] = useState<string | null>(null);
  const [isCodeViaApp, setIsCodeViaApp] = useState(true);
  const [passwordHint, setPasswordHint] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [twoFaPassword, setTwoFaPassword] = useState('');
  const [rawSessionInput, setRawSessionInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, configRes] = await Promise.all([
        apiFetch<TelegramStatus>('/v1/admin/telegram/status', token),
        apiFetch<TelegramConfigSummary>('/v1/admin/telegram/config', token),
      ]);
      setStatus(statusRes);
      setConfig(configRes);
      setApiIdInput(configRes.apiId ? String(configRes.apiId) : '');
      setChannelIdInput(configRes.channelId ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Telegram status');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<TelegramStatus>('/v1/admin/telegram/status', token),
      apiFetch<TelegramConfigSummary>('/v1/admin/telegram/config', token),
    ])
      .then(([statusRes, configRes]) => {
        if (cancelled) return;
        setStatus(statusRes);
        setConfig(configRes);
        setApiIdInput(configRes.apiId ? String(configRes.apiId) : '');
        setChannelIdInput(configRes.channelId ?? '');
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load Telegram status');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  async function runAction(action: 'connect' | 'verify' | 'disconnect') {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<TelegramStatus>('/v1/admin/telegram/status', token, {
        method: 'POST',
        body: { action },
      });
      setStatus(res);
      if (action === 'connect' && res.connected) {
        setNotice(`Connected to Telegram (${res.accountLabel ?? 'authorized account'}).`);
      } else if (action === 'verify' && res.canRead) {
        setNotice(`Verified channel access: ${res.channelTitle ?? res.channelId}.`);
      } else if (action === 'disconnect') {
        setNotice('Disconnected MTProto transport.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ config: TelegramConfigSummary; status: TelegramStatus }>(
        '/v1/admin/telegram/config',
        token,
        {
          method: 'POST',
          body: {
            apiId: apiIdInput.trim() === '' ? null : apiIdInput.trim(),
            apiHash: apiHashInput.trim() === '' ? undefined : apiHashInput.trim(),
            channelId: channelIdInput.trim() === '' ? null : channelIdInput.trim(),
            encryptionKey: encryptionKeyInput.trim() === '' ? undefined : encryptionKeyInput.trim(),
          },
        }
      );
      setConfig(res.config);
      setStatus(res.status);
      setApiIdInput(res.config.apiId ? String(res.config.apiId) : '');
      setChannelIdInput(res.config.channelId ?? '');
      // Clear secret inputs from browser memory once stored server-side
      setApiHashInput('');
      setEncryptionKeyInput('');
      setNotice('Telegram credentials encrypted and saved on the server.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Telegram configuration');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleClearConfig() {
    setSavingConfig(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ config: TelegramConfigSummary; status: TelegramStatus }>(
        '/v1/admin/telegram/config',
        token,
        { method: 'DELETE' }
      );
      setConfig(res.config);
      setStatus(res.status);
      setApiIdInput(res.config.apiId ? String(res.config.apiId) : '');
      setChannelIdInput(res.config.channelId ?? '');
      setApiHashInput('');
      setEncryptionKeyInput('');
      setChannels(null);
      setNotice('Cleared dashboard-saved credentials. Falling back to server environment variables.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear configuration');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleDiscoverChannels() {
    setLoadingChannels(true);
    setError(null);
    try {
      const res = await apiFetch<{ channels: TelegramChannelOption[] }>(
        '/v1/admin/telegram/channels',
        token
      );
      setChannels(res.channels);
      if (res.channels.length === 0) {
        setNotice('No channels found on this Telegram account yet. Create a private channel in Telegram first.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to list channels');
    } finally {
      setLoadingChannels(false);
    }
  }

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        authSessionId: string;
        step: 'code_required';
        isCodeViaApp: boolean;
      }>('/v1/admin/telegram/auth', token, {
        method: 'POST',
        body: { step: 'send_code', phoneNumber },
      });
      setAuthSessionId(res.authSessionId);
      setIsCodeViaApp(res.isCodeViaApp);
      setAuthStep('code_required');
      setPhoneCode('');
      setTwoFaPassword('');
      setPasswordHint(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send Telegram login code');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!authSessionId) return;
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<
        | { step: 'authenticated'; status: TelegramStatus; connectWarning: string | null }
        | { step: 'password_required'; authSessionId: string; passwordHint: string | null }
      >('/v1/admin/telegram/auth', token, {
        method: 'POST',
        body: { step: 'verify_code', authSessionId, phoneCode },
      });

      if (res.step === 'password_required') {
        setAuthStep('password_required');
        setPasswordHint(res.passwordHint);
        return;
      }

      setStatus(res.status);
      setAuthStep('idle');
      setAuthSessionId(null);
      setPhoneNumber('');
      setPhoneCode('');
      await loadAll();
      setNotice(
        res.connectWarning
          ? `Telegram account authenticated and encrypted session saved. Channel note: ${res.connectWarning}`
          : 'Telegram account authenticated, encrypted session saved, and storage channel connected.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleVerifyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!authSessionId) return;
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        step: 'authenticated';
        status: TelegramStatus;
        connectWarning: string | null;
      }>('/v1/admin/telegram/auth', token, {
        method: 'POST',
        body: { step: 'verify_password', authSessionId, password: twoFaPassword },
      });
      setStatus(res.status);
      setAuthStep('idle');
      setAuthSessionId(null);
      setPhoneNumber('');
      setPhoneCode('');
      setTwoFaPassword('');
      setPasswordHint(null);
      await loadAll();
      setNotice(
        res.connectWarning
          ? `Telegram account authenticated and encrypted session saved. Channel note: ${res.connectWarning}`
          : 'Telegram account authenticated, encrypted session saved, and storage channel connected.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleImportSession(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        step: 'authenticated';
        status: TelegramStatus;
        connectWarning: string | null;
      }>('/v1/admin/telegram/auth', token, {
        method: 'POST',
        body: { step: 'import_session', sessionString: rawSessionInput },
      });
      setStatus(res.status);
      setRawSessionInput('');
      await loadAll();
      setNotice(
        res.connectWarning
          ? `StringSession encrypted and saved. Channel note: ${res.connectWarning}`
          : 'StringSession encrypted, saved, and connected.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save StringSession');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleCancelAuth() {
    if (authSessionId) {
      try {
        await apiFetch('/v1/admin/telegram/auth', token, {
          method: 'POST',
          body: { step: 'cancel', authSessionId },
        });
      } catch {
        // ignore cancel cleanup failure
      }
    }
    setAuthStep('idle');
    setAuthSessionId(null);
    setPhoneCode('');
    setTwoFaPassword('');
    setPasswordHint(null);
  }

  function handleGenerateKey() {
    const generated = generateClientEncryptionKey();
    setEncryptionKeyInput(generated);
    setCopiedKey(false);
  }

  function handleCopyGeneratedKey() {
    if (!encryptionKeyInput) return;
    void navigator.clipboard.writeText(encryptionKeyInput);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  }

  const readyForAuth = Boolean(config?.hasApiId && config?.hasApiHash && config?.hasEncryptionKey);

  return (
    <div className="space-y-10">
      {error && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-sm text-neutral-950">
          {error}
        </div>
      )}

      {notice && (
        <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-xs font-mono text-neutral-950">
          {notice}
        </div>
      )}

      {/* Current MTProto Status */}
      {loading && !status ? (
        <div className="h-48 bg-neutral-50 animate-pulse" />
      ) : status ? (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-neutral-950">
                MTProto Client &amp; Channel Connection
              </h2>
              <p className="text-xs text-neutral-600 mt-1">
                Secrets such as API Hash, session strings, login codes, and encryption keys are stored encrypted on the server and never returned to browser JavaScript.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <button
                onClick={() => void runAction('connect')}
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap"
              >
                Connect
              </button>
              <button
                onClick={() => void runAction('verify')}
                disabled={busy}
                className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 disabled:opacity-50 whitespace-nowrap"
              >
                Verify Channel
              </button>
              <button
                onClick={() => void runAction('disconnect')}
                disabled={busy}
                className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950 disabled:opacity-50 whitespace-nowrap"
              >
                Disconnect
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 border-y border-neutral-200 divide-y md:divide-y-0 md:divide-x divide-neutral-200 text-sm">
            <div className="py-5 md:pr-8 space-y-2.5">
              <div className="text-xs font-medium text-neutral-500">Account &amp; Transport State</div>
              <div className="divide-y divide-neutral-100">
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Connection</span>
                  <span className="font-mono text-xs font-semibold text-neutral-950">
                    {status.connected ? 'CONNECTED' : 'DISCONNECTED'}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Configured</span>
                  <span className="font-mono text-xs">{status.configured ? 'YES' : 'NO'}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Account</span>
                  <span className="font-mono text-xs">{status.accountLabel ?? '—'}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Encrypted Session File</span>
                  <span className="font-mono text-xs">
                    {status.hasEncryptedSession ? 'PRESENT' : 'MISSING'}
                  </span>
                </div>
              </div>
            </div>

            <div className="py-5 md:pl-8 space-y-2.5">
              <div className="text-xs font-medium text-neutral-500">Private Storage Channel</div>
              <div className="divide-y divide-neutral-100">
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Channel ID</span>
                  <span className="font-mono text-xs">{status.channelId ?? 'Not set'}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Channel Title</span>
                  <span className="font-mono text-xs">{status.channelTitle ?? '—'}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Read / Write Permissions</span>
                  <span className="font-mono text-xs">
                    {status.canRead ? 'READ OK' : 'NO READ'} · {status.canWrite ? 'WRITE OK' : 'NO WRITE'}
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-neutral-600">Last Operation / Sync</span>
                  <span className="font-mono text-xs tabular-nums">
                    {formatTimestamp(status.lastSuccessfulOpAt ?? status.lastSuccessfulSyncAt)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {status.lastError && (
            <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 text-xs">
              <span className="font-semibold text-neutral-950">Last Connection Error: </span>
              <span className="font-mono text-neutral-700">{status.lastError}</span>
            </div>
          )}
        </section>
      ) : null}

      {/* Step 1: Paste Telegram API & Channel Data */}
      <section className="pt-8 border-t border-neutral-200 space-y-5">
        <div>
          <h3 className="font-display text-sm font-semibold text-neutral-950">
            Step 1 · Paste Telegram API &amp; Storage Channel Credentials
          </h3>
          <p className="mt-1 text-xs text-neutral-600 max-w-3xl">
            Paste your <code className="font-mono">TELEGRAM_API_ID</code> and{' '}
            <code className="font-mono">TELEGRAM_API_HASH</code> from{' '}
            <span className="font-mono">my.telegram.org</span>, your private{' '}
            <code className="font-mono">TELEGRAM_CHANNEL_ID</code>, and a{' '}
            <code className="font-mono">TELEGRAM_SESSION_ENCRYPTION_KEY</code>. Saved values are encrypted on the server and take effect immediately.
          </p>
        </div>

        <form onSubmit={handleSaveConfig} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
            <label className="space-y-1.5 block">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">TELEGRAM_API_ID</span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {config?.source.apiId ?? 'none'}
                </span>
              </div>
              <input
                type="text"
                inputMode="numeric"
                placeholder="Paste numeric API ID (e.g. 12345678)"
                value={apiIdInput}
                onChange={(e) => setApiIdInput(e.target.value)}
                className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">TELEGRAM_API_HASH</span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {config?.hasApiHash ? `saved (${config.source.apiHash})` : 'not set'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="off"
                placeholder={
                  config?.hasApiHash
                    ? 'Saved on server — paste a new hash only to replace'
                    : 'Paste API Hash from my.telegram.org'
                }
                value={apiHashInput}
                onChange={(e) => setApiHashInput(e.target.value)}
                className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">TELEGRAM_CHANNEL_ID</span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {config?.source.channelId ?? 'none'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  placeholder="Private channel ID (e.g. -1001234567890) or @username"
                  value={channelIdInput}
                  onChange={(e) => setChannelIdInput(e.target.value)}
                  className="flex-1 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
                {status?.hasEncryptedSession && (
                  <button
                    type="button"
                    onClick={() => void handleDiscoverChannels()}
                    disabled={loadingChannels}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingChannels ? 'animate-spin' : ''}`} />
                    {loadingChannels ? 'Loading...' : 'Find Channel'}
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-700">TELEGRAM_SESSION_ENCRYPTION_KEY</span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {config?.hasEncryptionKey ? `saved (${config.source.encryptionKey})` : 'not set'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  autoComplete="off"
                  placeholder={
                    config?.hasEncryptionKey
                      ? 'Saved on server — paste to rotate key'
                      : 'Min 8 characters (or click Generate)'
                  }
                  value={encryptionKeyInput}
                  onChange={(e) => setEncryptionKeyInput(e.target.value)}
                  className="flex-1 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
                <button
                  type="button"
                  onClick={handleGenerateKey}
                  className="text-xs font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 whitespace-nowrap"
                >
                  Generate
                </button>
                {encryptionKeyInput && (
                  <button
                    type="button"
                    onClick={handleCopyGeneratedKey}
                    className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:text-neutral-950 whitespace-nowrap"
                  >
                    {copiedKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedKey ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {channels && channels.length > 0 && (
            <div className="border-l-2 border-neutral-950 bg-neutral-50 px-4 py-3 space-y-2">
              <div className="text-xs font-medium text-neutral-950">
                Select one of your Telegram channels to populate TELEGRAM_CHANNEL_ID:
              </div>
              <div className="flex flex-wrap gap-4">
                {channels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setChannelIdInput(ch.id)}
                    className="text-left text-xs font-mono text-neutral-950 underline underline-offset-4 hover:text-neutral-600"
                  >
                    {ch.title} ({ch.id})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={savingConfig}
              className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {savingConfig ? 'Saving...' : 'Save Credentials'}
            </button>
            {config?.hasDashboardOverrides && (
              <button
                type="button"
                onClick={() => void handleClearConfig()}
                disabled={savingConfig}
                className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950"
              >
                Clear Saved Overrides
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Step 2: Authenticate Telegram Session Directly From Browser */}
      <section className="pt-8 border-t border-neutral-200 space-y-5">
        <div>
          <h3 className="font-display text-sm font-semibold text-neutral-950">
            Step 2 · Authenticate Telegram Account (Browser MTProto Login)
          </h3>
          <p className="mt-1 text-xs text-neutral-600 max-w-3xl">
            Sign in with your Telegram phone number (plus verification code and optional 2FA password), or paste an existing GramJS <code className="font-mono">StringSession</code>. The server encrypts and saves <code className="font-mono">telegram.session.enc</code> directly.
          </p>
        </div>

        {!readyForAuth ? (
          <div className="border-l-2 border-neutral-400 bg-neutral-50 px-4 py-3 text-xs text-neutral-700">
            Save <code className="font-mono">TELEGRAM_API_ID</code>,{' '}
            <code className="font-mono">TELEGRAM_API_HASH</code>, and{' '}
            <code className="font-mono">TELEGRAM_SESSION_ENCRYPTION_KEY</code> in Step 1 above to unlock browser sign-in.
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex items-center gap-6 border-b border-neutral-200">
              <button
                type="button"
                onClick={() => setAuthTab('phone')}
                className={`pb-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
                  authTab === 'phone'
                    ? 'border-neutral-950 text-neutral-950'
                    : 'border-transparent text-neutral-500 hover:text-neutral-950'
                }`}
              >
                Phone Number &amp; Code
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('session')}
                className={`pb-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
                  authTab === 'session'
                    ? 'border-neutral-950 text-neutral-950'
                    : 'border-transparent text-neutral-500 hover:text-neutral-950'
                }`}
              >
                Paste StringSession
              </button>
            </div>

            {authTab === 'phone' && (
              <>
                {authStep === 'idle' && (
                  <form onSubmit={handleSendCode} className="flex flex-col sm:flex-row gap-3 max-w-xl">
                    <input
                      type="tel"
                      required
                      placeholder="Phone number with country code (e.g. +15551234567)"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      className="flex-1 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {authBusy ? 'Sending Code...' : 'Send Login Code'}
                    </button>
                  </form>
                )}

                {authStep === 'code_required' && (
                  <form onSubmit={handleVerifyCode} className="space-y-3 max-w-xl">
                    <p className="text-xs text-neutral-700">
                      Enter the verification code sent to{' '}
                      <span className="font-mono font-semibold">{phoneNumber}</span>{' '}
                      {isCodeViaApp ? '(check your Telegram app messages)' : '(via SMS)'}.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        autoFocus
                        placeholder="Telegram login code (e.g. 12345)"
                        value={phoneCode}
                        onChange={(e) => setPhoneCode(e.target.value)}
                        className="flex-1 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={authBusy}
                        className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {authBusy ? 'Verifying...' : 'Verify Code'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCancelAuth()}
                        className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950 self-start sm:self-center"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {authStep === 'password_required' && (
                  <form onSubmit={handleVerifyPassword} className="space-y-3 max-w-xl">
                    <p className="text-xs text-neutral-700">
                      Two-step verification is enabled on this account.
                      {passwordHint ? ` Password hint: ${passwordHint}` : ''}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="password"
                        required
                        autoFocus
                        placeholder="Enter Telegram 2FA cloud password"
                        value={twoFaPassword}
                        onChange={(e) => setTwoFaPassword(e.target.value)}
                        className="flex-1 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={authBusy}
                        className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {authBusy ? 'Signing In...' : 'Complete Login'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCancelAuth()}
                        className="text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-950 self-start sm:self-center"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}

            {authTab === 'session' && (
              <form onSubmit={handleImportSession} className="space-y-3 max-w-2xl">
                <input
                  type="password"
                  required
                  autoComplete="off"
                  placeholder="Paste an existing GramJS StringSession..."
                  value={rawSessionInput}
                  onChange={(e) => setRawSessionInput(e.target.value)}
                  className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50"
                >
                  {authBusy ? 'Encrypting & Saving...' : 'Save Encrypted Session'}
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Optional CLI Authentication & Recovery Reference */}
      <section className="pt-8 border-t border-neutral-200 space-y-3">
        <h3 className="font-display text-sm font-semibold text-neutral-950">
          Optional Server CLI Setup
        </h3>
        <p className="text-xs text-neutral-600 max-w-3xl leading-relaxed">
          If you prefer terminal-only provisioning instead of the form above, set{' '}
          <code className="font-mono bg-neutral-100 px-1">TELEGRAM_API_ID</code>,{' '}
          <code className="font-mono bg-neutral-100 px-1">TELEGRAM_API_HASH</code>,{' '}
          <code className="font-mono bg-neutral-100 px-1">TELEGRAM_CHANNEL_ID</code>, and{' '}
          <code className="font-mono bg-neutral-100 px-1">TELEGRAM_SESSION_ENCRYPTION_KEY</code> in{' '}
          <code className="font-mono">.env</code> and run{' '}
          <code className="font-mono bg-neutral-100 px-1">npm run telegram:login</code>. If authorization ever expires, re-authenticate in Step 2 above (or re-run the CLI command) and click <strong>Connect</strong>.
        </p>
      </section>
    </div>
  );
}
