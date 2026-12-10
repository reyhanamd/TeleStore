import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { loadConfig } from '@telestore/shared';
import { GramJSTelegramTransport } from '@telestore/telegram-adapter';

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    const config = loadConfig();
    console.log('TeleStore MTProto Authentication Setup');
    console.log('--------------------------------------');

    const apiIdRaw =
      config.TELEGRAM_API_ID?.toString() ||
      (await rl.question('Enter Telegram API ID (from my.telegram.org): ')).trim();
    const apiId = Number(apiIdRaw);
    if (!Number.isInteger(apiId) || apiId <= 0) {
      throw new Error('TELEGRAM_API_ID must be a positive integer.');
    }

    const apiHash =
      config.TELEGRAM_API_HASH ||
      (await rl.question('Enter Telegram API Hash: ')).trim();
    if (!apiHash) {
      throw new Error('TELEGRAM_API_HASH is required.');
    }

    const encryptionKey =
      config.TELEGRAM_SESSION_ENCRYPTION_KEY ||
      (await rl.question('Enter Session Encryption Key (min 8 chars, store safely): ')).trim();
    if (encryptionKey.length < 8) {
      throw new Error('TELEGRAM_SESSION_ENCRYPTION_KEY must be at least 8 characters.');
    }

    const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
      connectionRetries: 5,
    });

    await client.start({
      phoneNumber: async () => (await rl.question('Enter phone number (e.g. +15551234567): ')).trim(),
      password: async () => (await rl.question('Enter 2FA password (leave empty if disabled): ')).trim(),
      phoneCode: async () => (await rl.question('Enter Telegram login code: ')).trim(),
      onError: (err) => {
        console.error('Authentication error:', err.message);
      },
    });

    const sessionStr = String(client.session.save());
    GramJSTelegramTransport.saveEncryptedSession(
      config.TELEGRAM_SESSION_FILE,
      sessionStr,
      encryptionKey
    );
    console.log(`Encrypted session persisted to ${config.TELEGRAM_SESSION_FILE} (mode 0600).`);

    if (config.TELEGRAM_CHANNEL_ID) {
      const channelRef = /^-?\d+$/.test(config.TELEGRAM_CHANNEL_ID)
        ? Number(config.TELEGRAM_CHANNEL_ID)
        : config.TELEGRAM_CHANNEL_ID;
      const entity = await client.getEntity(channelRef);
      const title = (entity as { title?: string }).title ?? config.TELEGRAM_CHANNEL_ID;
      console.log(`Verified access to storage channel: ${title}`);
    } else {
      console.log('Set TELEGRAM_CHANNEL_ID in your environment before starting TeleStore writes.');
    }

    await client.disconnect();
    console.log('Login complete. Keep TELEGRAM_SESSION_ENCRYPTION_KEY backed up separately.');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('TeleStore login failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
