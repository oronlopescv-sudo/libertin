import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/context/auth-context';
import ErrorBoundary from '@/components/error-boundary';

export const metadata: Metadata = {
  metadataBase: new URL('https://xlibertine.com'),
  title: 'xlibertine - Rencontres Libertines, Couples & Célibataires',
  description: 'La plateforme française de référence pour rencontres libertines. Couples, célibataires, profils vérifiés, discrétion absolue et communauté 100% francophone.',
  icons: {
    icon: '/favicon.ico',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'xlibertine - Site Libertine Premium',
    description: 'Rencontres libertines vérifiées, soirées privées, tchat en temps réel et communauté bienveillante.',
    locale: 'fr_FR',
    type: 'website',
    url: 'https://xlibertine.com',
    siteName: 'xlibertine',
    images: [{ url: '/og-xlibertine.png', width: 1200, height: 630, alt: 'xlibertine — Rencontres libertines vérifiées' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'xlibertine - Rencontres Libertines',
    description: 'Rencontres libertines vérifiées, soirées privées, tchat en temps réel et communauté bienveillante.',
    images: ['/og-xlibertine.png'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className="dark">
      <body suppressHydrationWarning className="bg-[#12091A] text-[#F5F0F8] antialiased selection:bg-[#D4145A] selection:text-white min-h-screen flex flex-col">
        <ErrorBoundary>
          <AuthProvider>
            {children}
          </AuthProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}


