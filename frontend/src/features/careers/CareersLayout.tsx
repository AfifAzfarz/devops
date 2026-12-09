import { Link, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BriefcaseBusiness } from 'lucide-react';
import apiClient from '@/api/client';

interface Branding { name: string; logoUrl: string }

/** Standalone shell for the public careers site: no staff chrome, no socket. */
export function CareersLayout() {
  const { data: branding } = useQuery({
    queryKey: ['public-branding'],
    queryFn: async () => (await apiClient.get('/branding')).data.data as Branding,
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b dark:border-gray-800 bg-card">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          {branding?.logoUrl ? (
            <img src={branding.logoUrl} alt={branding.name || 'Company logo'} className="h-8 w-auto max-w-[160px] object-contain" />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
              <BriefcaseBusiness className="h-4 w-4 text-primary" />
            </div>
          )}
          <Link to="/careers" className="text-lg font-semibold">{branding?.name || 'Careers'}</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8"><Outlet /></main>
      <footer className="border-t dark:border-gray-800 py-4">
        <p className="mx-auto max-w-5xl px-4 text-xs text-muted-foreground">
          Applications submitted here go directly to our HR team.
        </p>
      </footer>
    </div>
  );
}
