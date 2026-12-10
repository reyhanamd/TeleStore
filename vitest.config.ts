import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      '@telestore/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@telestore/security': path.resolve(__dirname, 'packages/security/src/index.ts'),
      '@telestore/storage-protocol': path.resolve(__dirname, 'packages/storage-protocol/src/index.ts'),
      '@telestore/database-index': path.resolve(__dirname, 'packages/database-index/src/index.ts'),
      '@telestore/telegram-adapter': path.resolve(__dirname, 'packages/telegram-adapter/src/index.ts'),
      '@telestore/file-manager': path.resolve(__dirname, 'packages/file-manager/src/index.ts'),
      '@telestore/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@telestore/client': path.resolve(__dirname, 'packages/client-sdk/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true,
  },
});
