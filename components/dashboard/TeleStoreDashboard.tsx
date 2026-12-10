'use client';

import React, { useEffect, useState } from 'react';
import { Menu, RefreshCw, X } from 'lucide-react';
import { apiFetch } from './api-client';
import { NAV_ITEMS, type NavSectionId } from './types';
import { OverviewSection } from './OverviewSection';
import { ProjectsSection } from './ProjectsSection';
import { CollectionsSection } from './CollectionsSection';
import { RecordsSection } from './RecordsSection';
import { FilesSection } from './FilesSection';
import { OperationsSection } from './OperationsSection';
import { TelegramSection } from './TelegramSection';
import { SyncSection } from './SyncSection';
import { BackupsSection } from './BackupsSection';
import { DocsSection } from './DocsSection';
import { SettingsSection } from './SettingsSection';

interface AuthStatus {
  requiresSetup: boolean;
  configuredViaEnv: boolean;
  authenticated: boolean;
}

export function TeleStoreDashboard() {
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<NavSectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [recordDrilldown, setRecordDrilldown] = useState<{ projectId: string; collection: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<AuthStatus>('/v1/admin/auth', token)
      .then((status) => {
        if (!cancelled) {
          setAuthStatus(status);
          if (token && !status.authenticated) {
            setToken(null);
            setAuthError('Administrative session expired. Please sign in again.');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Unable to reach TeleStore API');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!authStatus) return;
    setAuthError(null);

    if (authStatus.requiresSetup && passcode !== confirmPasscode) {
      setAuthError('Passcodes do not match.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await apiFetch<{ token: string }>('/v1/admin/auth', null, {
        method: 'POST',
        body: {
          action: authStatus.requiresSetup ? 'claim' : 'login',
          passcode,
        },
      });
      setToken(res.token);
      setPasscode('');
      setConfirmPasscode('');
      setAuthStatus({ ...authStatus, requiresSetup: false, authenticated: true });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  }

  function handleSignOut() {
    setToken(null);
    setPasscode('');
    setConfirmPasscode('');
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
  }

  function handleSelectCollection(projectId: string, collectionName: string, targetTab: NavSectionId) {
    setRecordDrilldown({ projectId, collection: collectionName });
    setActiveTab(targetTab);
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-2">
          <div className="font-display text-lg font-semibold text-neutral-950">TeleStore</div>
          <p className="text-xs text-neutral-500">Connecting to local engine...</p>
          {authError && <p className="pt-2 text-xs text-neutral-950">{authError}</p>}
        </div>
      </div>
    );
  }

  if (!token) {
    const isSetup = authStatus.requiresSetup;
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-6">
          <div className="border-b border-neutral-200 pb-5">
            <div className="font-display text-xl font-semibold tracking-tight text-neutral-950">TeleStore</div>
            <h1 className="mt-4 font-display text-base font-semibold text-neutral-950">
              {isSetup ? 'Initialize Administrator Access' : 'Administrator Sign In'}
            </h1>
            <p className="mt-1.5 text-xs text-neutral-600 leading-relaxed">
              {isSetup
                ? 'Set an administrator passcode (min 8 characters) to protect project creation, API key issuance, sync, and backups.'
                : 'Enter your administrator passcode to manage TeleStore projects, Telegram connection, and storage engine.'}
            </p>
          </div>

          {authError && (
            <div className="border-l-2 border-neutral-950 bg-neutral-50 px-3.5 py-2.5 text-xs text-neutral-950">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-neutral-700">Administrator Passcode</span>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                minLength={isSetup ? 8 : 1}
                required
                autoFocus
                className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2.5 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
              />
            </label>

            {isSetup && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-700">Confirm Passcode</span>
                <input
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  minLength={8}
                  required
                  className="w-full bg-neutral-50 border-b border-neutral-300 px-3 py-2.5 text-sm text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full px-4 py-2.5 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {authBusy
                ? 'Verifying...'
                : isSetup
                  ? 'Claim Administrator Access'
                  : 'Sign In'}
            </button>
          </form>

          <p className="pt-2 border-t border-neutral-100 text-[11px] text-neutral-500 leading-relaxed">
            Session tokens are verified server-side and kept strictly in memory. You can also configure{' '}
            <code className="font-mono">TELESTORE_ADMIN_PASSCODE</code> in server secrets.
          </p>
        </div>
      </div>
    );
  }

  const activeItem = NAV_ITEMS.find((item) => item.id === activeTab)!;

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 border-r border-neutral-200 bg-white">
        <div className="h-14 px-6 flex items-center">
          <span className="font-display text-base font-bold tracking-tight text-neutral-950 whitespace-nowrap">
            TeleStore
          </span>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full text-left px-3 py-2 text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-neutral-950 text-white font-medium'
                    : 'text-neutral-600 hover:bg-neutral-100/80 hover:text-neutral-950'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 bg-white border-r border-neutral-200 h-full flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-neutral-200">
              <span className="font-display text-base font-bold">TeleStore</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-1.5 text-neutral-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 text-sm ${
                    activeTab === item.id
                      ? 'bg-neutral-950 text-white font-medium'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
          <div
            className="flex-1 bg-black/30"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 md:pl-60 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="h-14 px-4 sm:px-10 border-b border-neutral-200 flex items-center justify-between gap-4 bg-white/95 backdrop-blur-xs sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="md:hidden p-1.5 text-neutral-950 hover:bg-neutral-100"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-neutral-400 whitespace-nowrap">TeleStore</span>
              <span className="text-neutral-300" aria-hidden="true">/</span>
              <h1 className="font-display font-semibold text-neutral-950 truncate">
                {activeItem.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              onClick={() => setRefreshSignal((n) => n + 1)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-950 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <span className="text-neutral-200" aria-hidden="true">|</span>
            <button
              onClick={handleSignOut}
              className="text-xs font-medium text-neutral-600 hover:text-neutral-950 whitespace-nowrap shrink-0"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-10 sm:py-8 max-w-[1280px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewSection
              token={token}
              onNavigate={setActiveTab}
              refreshSignal={refreshSignal}
            />
          )}
          {activeTab === 'projects' && (
            <ProjectsSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'collections' && (
            <CollectionsSection
              token={token}
              refreshSignal={refreshSignal}
              onSelectCollection={handleSelectCollection}
            />
          )}
          {activeTab === 'records' && (
            <RecordsSection
              key={`${recordDrilldown?.projectId ?? ''}:${recordDrilldown?.collection ?? ''}`}
              token={token}
              refreshSignal={refreshSignal}
              initialProjectId={recordDrilldown?.projectId}
              initialCollection={recordDrilldown?.collection}
            />
          )}
          {activeTab === 'files' && (
            <FilesSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'operations' && (
            <OperationsSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'telegram' && (
            <TelegramSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'sync' && (
            <SyncSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'backups' && (
            <BackupsSection token={token} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'docs' && <DocsSection />}
          {activeTab === 'settings' && (
            <SettingsSection token={token} refreshSignal={refreshSignal} />
          )}
        </main>
      </div>
    </div>
  );
}
