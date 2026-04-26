import { Sidebar } from '@/components/dashboard/sidebar';
import { Header } from '@/components/dashboard/header';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surface-primary">
      <Sidebar />
      <div className="pl-[240px]">
        <Header />
        <main className="px-8 py-8">{children}</main>
      </div>
    </div>
  );
}
