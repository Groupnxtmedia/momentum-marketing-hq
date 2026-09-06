import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL('https://momentum-marketing-hq.dean731508.chatgpt.site'),
  title: 'Momentum — Marketing Productivity',
  description: 'Plan your work, log your wins, and track marketing momentum.',
  icons: {
    icon: [{ url: '/favicon.png?v=2', type: 'image/png', sizes: '512x512' }],
    apple: [{ url: '/favicon.png?v=2', type: 'image/png', sizes: '512x512' }],
  },
  openGraph: {
    title: 'Momentum — Marketing Productivity',
    description: 'Plan the work. Log the wins.',
    type: 'website',
    url: 'https://momentum-marketing-hq.dean731508.chatgpt.site',
    images: [{ url: '/og.png', width: 1680, height: 945, alt: 'Momentum — Plan the work. Log the wins.' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Momentum — Marketing Productivity',
    description: 'Plan the work. Log the wins.',
    images: ['/og.png'],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
