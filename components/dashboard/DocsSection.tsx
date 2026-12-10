'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';

interface OpenApiDoc {
  openapi: string;
  info: { title: string; version: string; description: string };
  paths: Record<
    string,
    Record<
      string,
      {
        summary?: string;
        tags?: string[];
        parameters?: Array<{ name: string; in: string; required?: boolean }>;
      }
    >
  >;
}

const CURL_EXAMPLE = `curl -X POST http://localhost:3000/v1/records \\
  -H "Authorization: Bearer YOUR_PROJECT_API_KEY" \\
  -H "Idempotency-Key: op-article-001" \\
  -H "Content-Type: application/json" \\
  -d '{
    "collection": "articles",
    "data": {
      "title": "Example",
      "description": "Stored using TeleStore"
    }
  }'`;

const TS_SDK_EXAMPLE = `import { createTeleStore } from "@telestore/client";

const db = createTeleStore({
  baseUrl: process.env.TELESTORE_URL!,
  apiKey: process.env.TELESTORE_API_KEY!,
});

const result = await db.collection("articles").insert({
  title: "Example article",
  description: "This record is stored through TeleStore.",
});

const article = await db.collection("articles").get(result.id);
const list = await db.collection("articles").list({ limit: 20 });`;

const JS_FETCH_EXAMPLE = `const response = await fetch("http://localhost:3000/v1/collections/articles/records?limit=20", {
  headers: {
    Authorization: \`Bearer \${process.env.TELESTORE_API_KEY}\`,
  },
});
const payload = await response.json();
console.log(payload.data.items);`;

const NODE_FILE_EXAMPLE = `import { createTeleStore } from "@telestore/client";
import fs from "node:fs";

const db = createTeleStore({
  baseUrl: "http://localhost:3000",
  apiKey: process.env.TELESTORE_API_KEY!,
});

const uploaded = await db.files.upload({
  filename: "guide.pdf",
  mimeType: "application/pdf",
  content: fs.readFileSync("./guide.pdf"),
});

const downloadedBytes = await db.files.download(uploaded.id);`;

export function DocsSection() {
  const [spec, setSpec] = useState<OpenApiDoc | null>(null);
  const [activeTab, setActiveTab] = useState<'onboarding' | 'openapi' | 'sdk'>('openapi');
  const [codeTab, setCodeTab] = useState<'curl' | 'typescript' | 'javascript' | 'nodejs'>('curl');
  const [copied, setCopied] = useState(false);

  // Interactive endpoint runner
  const [testPath, setTestPath] = useState('/v1/health');
  const [testMethod, setTestMethod] = useState<'GET' | 'POST'>('GET');
  const [testBearer, setTestBearer] = useState('');
  const [testBody, setTestBody] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    fetch('/v1/openapi.json')
      .then((r) => r.json())
      .then((data: OpenApiDoc) => setSpec(data))
      .catch(() => setSpec(null));
  }, []);

  const codeMap: Record<typeof codeTab, string> = {
    curl: CURL_EXAMPLE,
    typescript: TS_SDK_EXAMPLE,
    javascript: JS_FETCH_EXAMPLE,
    nodejs: NODE_FILE_EXAMPLE,
  };

  function copySnippet(text: string) {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function runInteractiveRequest(e: React.FormEvent) {
    e.preventDefault();
    setTestResult('Executing...');
    try {
      const headers: Record<string, string> = {};
      if (testBearer.trim()) {
        headers.Authorization = `Bearer ${testBearer.trim()}`;
      }
      if (testMethod === 'POST' && testBody.trim()) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(testPath, {
        method: testMethod,
        headers,
        body: testMethod === 'POST' && testBody.trim() ? testBody : undefined,
      });
      const json = await res.json();
      setTestResult(JSON.stringify(json, null, 2));
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Request failed');
    }
  }

  return (
    <div className="space-y-10">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-6 border-b border-neutral-200">
        <button
          onClick={() => setActiveTab('openapi')}
          className={`pb-2.5 text-xs font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
            activeTab === 'openapi'
              ? 'border-neutral-950 text-neutral-950'
              : 'border-transparent text-neutral-500 hover:text-neutral-950'
          }`}
        >
          Interactive OpenAPI Reference
        </button>
        <button
          onClick={() => setActiveTab('sdk')}
          className={`pb-2.5 text-xs font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
            activeTab === 'sdk'
              ? 'border-neutral-950 text-neutral-950'
              : 'border-transparent text-neutral-500 hover:text-neutral-950'
          }`}
        >
          Client SDK &amp; Code Examples
        </button>
        <button
          onClick={() => setActiveTab('onboarding')}
          className={`pb-2.5 text-xs font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
            activeTab === 'onboarding'
              ? 'border-neutral-950 text-neutral-950'
              : 'border-transparent text-neutral-500 hover:text-neutral-950'
          }`}
        >
          Getting Started Guide
        </button>
      </div>

      {activeTab === 'openapi' && (
        <div className="space-y-10">
          <section className="space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-neutral-950">
                Interactive API Explorer
              </h2>
              <p className="mt-1 text-xs text-neutral-600">
                Base URL: <code className="font-mono">/v1</code> · OpenAPI spec served at{' '}
                <a href="/v1/openapi.json" target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  /v1/openapi.json
                </a>
              </p>
            </div>

            <form onSubmit={runInteractiveRequest} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
                <select
                  value={testMethod}
                  onChange={(e) => setTestMethod(e.target.value as 'GET' | 'POST')}
                  className="bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
                <input
                  type="text"
                  value={testPath}
                  onChange={(e) => setTestPath(e.target.value)}
                  className="md:col-span-2 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
                <input
                  type="password"
                  placeholder="Optional Bearer API Key (ts_live_...)"
                  value={testBearer}
                  onChange={(e) => setTestBearer(e.target.value)}
                  className="md:col-span-2 bg-neutral-50 border-b border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 whitespace-nowrap"
                >
                  <Play className="w-3 h-3" />
                  Send
                </button>
              </div>
              {testMethod === 'POST' && (
                <textarea
                  rows={3}
                  placeholder="JSON request body..."
                  value={testBody}
                  onChange={(e) => setTestBody(e.target.value)}
                  className="w-full bg-neutral-50 border-b border-neutral-300 p-3 font-mono text-xs text-neutral-950 focus:outline-none focus:border-neutral-950 focus:bg-white transition-colors"
                />
              )}
            </form>

            {testResult && (
              <pre className="border-l-2 border-neutral-950 bg-neutral-50 p-4 font-mono text-xs overflow-x-auto max-h-64">
                {testResult}
              </pre>
            )}
          </section>

          {/* Endpoint Reference Table */}
          {spec && (
            <section className="pt-8 border-t border-neutral-200 overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-300 text-xs font-medium text-neutral-500">
                    <th className="py-2.5 pr-4">Method</th>
                    <th className="py-2.5 px-4">Endpoint</th>
                    <th className="py-2.5 px-4">Summary</th>
                    <th className="py-2.5 pl-4 text-right">Try</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {Object.entries(spec.paths).flatMap(([route, methods]) =>
                    Object.entries(methods).map(([method, meta]) => (
                      <tr key={`${method}:${route}`} className="hover:bg-neutral-50/70">
                        <td className="py-2.5 pr-4 font-mono text-xs font-semibold uppercase">
                          {method}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-neutral-950">{route}</td>
                        <td className="py-2.5 px-4 text-xs text-neutral-600">{meta.summary ?? '—'}</td>
                        <td className="py-2.5 pl-4 text-right">
                          <button
                            onClick={() => {
                              setTestPath(route);
                              setTestMethod(method.toUpperCase() === 'POST' ? 'POST' : 'GET');
                            }}
                            className="text-xs font-medium text-neutral-950 underline underline-offset-4"
                          >
                            Load
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}

      {activeTab === 'sdk' && (
        <div className="space-y-10">
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200">
              <div className="flex flex-wrap items-center gap-6">
                {(['curl', 'typescript', 'javascript', 'nodejs'] as const).map((lang) => (
                  <button
                    key={lang}
                    onClick={() => setCodeTab(lang)}
                    className={`pb-2 text-xs font-mono uppercase border-b-2 -mb-px transition-colors ${
                      codeTab === lang
                        ? 'border-neutral-950 text-neutral-950 font-semibold'
                        : 'border-transparent text-neutral-500 hover:text-neutral-950'
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
              <button
                onClick={() => copySnippet(codeMap[codeTab])}
                className="inline-flex items-center gap-1.5 pb-2 text-xs font-medium text-neutral-800 hover:text-neutral-950"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="border-l-2 border-neutral-950 bg-neutral-50 p-4 font-mono text-xs overflow-x-auto leading-relaxed">
              {codeMap[codeTab]}
            </pre>
          </section>

          <section className="pt-8 border-t border-neutral-200 space-y-2 text-sm text-neutral-700">
            <h3 className="font-display text-sm font-semibold text-neutral-950">
              Browser vs. Server-Side Integration Security
            </h3>
            <p className="text-xs leading-relaxed max-w-3xl">
              Never embed privileged write or read/write project API keys (<code className="font-mono">ts_live_...</code>) inside public browser JavaScript bundles. For frontend websites, place your TeleStore calls inside Next.js Server Components, API proxy routes, or backend functions. If public client-side reads are required, create a dedicated <code className="font-mono">read</code>-scoped key behind a rate-limited read-only endpoint.
            </p>
          </section>
        </div>
      )}

      {activeTab === 'onboarding' && (
        <section className="space-y-4 text-sm text-neutral-800 max-w-3xl">
          <h2 className="font-display text-sm font-semibold text-neutral-950">
            Getting Started with TeleStore
          </h2>
          <ol className="list-decimal list-inside space-y-2.5 text-sm leading-relaxed">
            <li>
              <strong>Understand TeleStore</strong>: TeleStore stores versioned JSON records, metadata events, tombstones, and chunked files in a dedicated private Telegram channel via GramJS MTProto, while maintaining a fast, rebuildable local SQLite index.
            </li>
            <li>
              <strong>Start the Backend</strong>: Configure <code className="font-mono text-xs">.env</code> from <code className="font-mono text-xs">.env.example</code> and run <code className="font-mono text-xs">npm run dev</code> (port 3000).
            </li>
            <li>
              <strong>Obtain Telegram API Credentials</strong>: Register an app at <span className="font-mono text-xs">my.telegram.org</span> to obtain <code className="font-mono text-xs">TELEGRAM_API_ID</code> and <code className="font-mono text-xs">TELEGRAM_API_HASH</code>.
            </li>
            <li>
              <strong>Create a Private Storage Channel</strong>: Create a private Telegram channel and save <code className="font-mono text-xs">TELEGRAM_CHANNEL_ID</code>, <code className="font-mono text-xs">TELEGRAM_API_ID</code>, <code className="font-mono text-xs">TELEGRAM_API_HASH</code>, and <code className="font-mono text-xs">TELEGRAM_SESSION_ENCRYPTION_KEY</code> in the <strong>Telegram</strong> tab (or in <code className="font-mono text-xs">.env</code>).
            </li>
            <li>
              <strong>Connect Telegram</strong>: Sign in with your phone number and verification code directly on the <strong>Telegram</strong> tab (or run <code className="font-mono text-xs">npm run telegram:login</code> on the server) to save the AES-256-GCM encrypted MTProto session.
            </li>
            <li>
              <strong>Create a Project</strong>: Open the <strong>Projects</strong> page and create a project for your website.
            </li>
            <li>
              <strong>Generate an API Key</strong>: Generate a scoped <code className="font-mono text-xs">ts_live_...</code> API key and copy it immediately into your website&apos;s server environment variables.
            </li>
            <li>
              <strong>Create a Collection</strong>: Create collections such as <code className="font-mono text-xs">articles</code>, <code className="font-mono text-xs">surahs</code>, or <code className="font-mono text-xs">settings</code>.
            </li>
            <li>
              <strong>Insert &amp; Retrieve Records</strong>: Use <code className="font-mono text-xs">POST /v1/records</code> and <code className="font-mono text-xs">GET /v1/records/:recordId</code> (or the <code className="font-mono text-xs">@telestore/client</code> SDK).
            </li>
            <li>
              <strong>Verify &amp; Back Up</strong>: Run <code className="font-mono text-xs">npm run backup:create</code> regularly so you always hold an independent verified ZIP archive outside Telegram.
            </li>
          </ol>
        </section>
      )}
    </div>
  );
}
