import { TeleStoreEngine } from '@telestore/core';

async function main() {
  console.log('TeleStore Index Rebuild');
  console.log('-----------------------');
  const engine = new TeleStoreEngine();
  try {
    console.log('Connecting to Telegram storage channel...');
    await engine.transport.connect();
    console.log('Fetching channel history and rebuilding into temporary SQLite database...');
    const result = await engine.runSync('complete_rebuild', 'cli:index:rebuild');
    console.log(`Processed messages: ${result.processed}`);
    console.log(`Applied envelopes:  ${result.applied}`);
    console.log(`Reconciled ops:     ${result.reconciledOperations}`);
    console.log(`Malformed reports:  ${result.malformedErrors.length}`);
    if (result.malformedErrors.length > 0) {
      for (const err of result.malformedErrors) {
        console.warn('  [INTEGRITY WARNING]', err);
      }
    }
    const integrity = engine.index.checkIntegrity();
    console.log(`SQLite integrity:   ${integrity.result}`);
    await engine.transport.disconnect();
  } finally {
    engine.index.close();
  }
}

main().catch((err) => {
  console.error('Index rebuild failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
