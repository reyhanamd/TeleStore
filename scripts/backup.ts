import { TeleStoreEngine } from '@telestore/core';

async function main() {
  console.log('TeleStore Verified Backup Export');
  console.log('--------------------------------');
  const engine = new TeleStoreEngine();
  try {
    const projectId = process.argv[2];
    const result = await engine.createBackup({
      projectId: projectId || undefined,
      actor: 'cli:backup',
    });
    console.log(`Backup ID:        ${result.manifest.backupId}`);
    console.log(`Archive Path:     ${result.archivePath}`);
    console.log(`Projects:         ${result.manifest.projectIds.length}`);
    console.log(`Records:          ${result.manifest.recordCount}`);
    console.log(`Files:            ${result.manifest.fileCount}`);
    console.log(`Verified:         ${result.verification.verified}`);
    console.log(`Valid Checksums:  ${result.verification.validChecksums}/${result.verification.checkedFiles}`);
  } finally {
    engine.index.close();
  }
}

main().catch((err) => {
  console.error('Backup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
