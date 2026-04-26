import { Sidebar } from '@/components/dashboard/sidebar';
import { Header } from '@/components/dashboard/header';
import { Providers } from './providers';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <div className="min-h-screen bg-surface-primary">
        <Sidebar />
        <div className="pl-[240px]">
          <Header />
          <main className="px-8 py-8">{children}</main>
        </div>
      </div>
    </Providers>
  );
}
