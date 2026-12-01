import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'LocalBite | Neighborhood kitchens',
  description: 'Order from neighborhood kitchens and follow your meal from payment to preparation.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
