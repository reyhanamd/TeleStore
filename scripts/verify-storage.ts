import { TeleStoreEngine } from '@telestore/core';

async function main() {
  console.log('TeleStore Storage Verification');
  console.log('----------------------------');
  const engine = new TeleStoreEngine();
  try {
    const health = engine.getStorageHealth();
    console.log(`SQLite DB Path:     ${health.databasePath}`);
    console.log(`Schema Version:     ${health.schemaVersion}`);
    console.log(`SQLite Integrity:   ${health.integrityResult}`);
    console.log(`Active Projects:    ${health.usage.totalProjects}`);
    console.log(`Active Collections: ${health.usage.totalCollections}`);
    console.log(`Active Records:     ${health.usage.totalRecords}`);
    console.log(`Active Files:       ${health.usage.totalFiles}`);

    const tg = await engine.getTelegramStatus();
    console.log(`Telegram Configured:${tg.configured ? ' yes' : ' no'}`);
    if (tg.configured) {
      await engine.transport.verifyChannelAccess();
      const verified = await engine.getTelegramStatus();
      console.log(`Channel Title:      ${verified.channelTitle}`);
      console.log(`Read / Write:       ${verified.canRead} / ${verified.canWrite}`);
      await engine.transport.disconnect();
    } else {
      console.log(`Missing config:     ${tg.missingRequirements.join(', ')}`);
    }
  } finally {
    engine.index.close();
  }
}

main().catch((err) => {
  console.error('Storage verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
