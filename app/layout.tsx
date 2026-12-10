import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, Public_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display',
});

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'TeleStore — Telegram-Backed Database & File Storage Engine',
  description:
    'Personal reusable database and file-storage infrastructure platform powered by Telegram MTProto, versioned protocol envelopes, and a rebuildable SQLite index.',
  openGraph: {
    title: 'TeleStore — Telegram-Backed Database & File Storage Engine',
    description:
      'Personal reusable database and file-storage infrastructure platform powered by Telegram MTProto and SQLite.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TeleStore — Telegram-Backed Database & File Storage Engine',
    description:
      'Personal reusable database and file-storage infrastructure platform powered by Telegram MTProto and SQLite.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${publicSans.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="bg-white text-neutral-950 font-sans antialiased selection:bg-neutral-950 selection:text-white"
      >
        {children}
      </body>
    </html>
  );
}
