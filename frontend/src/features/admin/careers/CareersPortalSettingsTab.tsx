import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import toast from '@/lib/toast';
import apiClient from '@/api/client';

const PREFIX = 'careers_portal.';
const DEFAULTS = {
  enabled: false,
  subdomain: '',
  turnstileSiteKey: '1x00000000000000000000AA',
  staffNotifyEmail: '',
};

/** Superadmin-only config for the public careers site. The Turnstile secret
 *  is write-only: it is never read back into the form. */
export function CareersPortalSettingsTab() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(DEFAULTS);
  const [secret, setSecret] = useState('');
  const [loaded, setLoaded] = useState(false);

  const { data: settings, isLoading } = useQuery({
    queryKey: ['careers-portal-settings'],
    queryFn: async () => (await apiClient.get('/settings')).data?.data as Record<string, unknown>,
  });

  useEffect(() => {
    if (!settings || loaded) return;
    const read = <T,>(key: string, fallback: T): T => (settings[`${PREFIX}${key}`] as T | undefined) ?? fallback;
    setForm({
      enabled: read('enabled', false),
      subdomain: read('subdomain', ''),
      turnstileSiteKey: read('turnstileSiteKey', DEFAULTS.turnstileSiteKey),
      staffNotifyEmail: read('staffNotifyEmail', ''),
    });
    setLoaded(true);
  }, [settings, loaded]);

  const save = useMutation({
    mutationFn: async () => {
      const entries = [
        { key: `${PREFIX}enabled`, value: form.enabled, group: 'careers_portal' },
        { key: `${PREFIX}subdomain`, value: form.subdomain, group: 'careers_portal' },
        { key: `${PREFIX}turnstileSiteKey`, value: form.turnstileSiteKey, group: 'careers_portal' },
        { key: `${PREFIX}staffNotifyEmail`, value: form.staffNotifyEmail, group: 'careers_portal' },
      ];
      if (secret.trim()) {
        entries.push({ key: `${PREFIX}turnstileSecretKey`, value: secret.trim(), group: 'careers_portal' });
      }
      await apiClient.put('/settings', { settings: entries });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['careers-portal-settings'] });
      setSecret('');
      toast.success('Careers portal settings saved');
    },
    onError: () => toast.error('Could not save careers portal settings'),
  });

  if (isLoading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading settings…</p>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Careers Portal</CardTitle>
        <CardDescription>Public job applications. Requires a dedicated hostname and real Turnstile keys in production.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-md border dark:border-gray-800 px-3 py-2">
          <div><p className="text-sm font-medium">Portal enabled</p><p className="text-xs text-muted-foreground">Applicants can view published openings and apply.</p></div>
          <Switch checked={form.enabled} onCheckedChange={(enabled) => setForm((value) => ({ ...value, enabled }))} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label>Subdomain</Label><Input value={form.subdomain} onChange={(e) => setForm((v) => ({ ...v, subdomain: e.target.value }))} placeholder="careers.example.com" /></div>
          <div className="space-y-2"><Label>Turnstile site key</Label><Input value={form.turnstileSiteKey} onChange={(e) => setForm((v) => ({ ...v, turnstileSiteKey: e.target.value }))} placeholder="Public site key" /></div>
          <div className="space-y-2"><Label>Turnstile secret key</Label><Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Leave blank to keep stored key" /></div>
          <div className="space-y-2"><Label>HR notification email</Label><Input value={form.staffNotifyEmail} onChange={(e) => setForm((v) => ({ ...v, staffNotifyEmail: e.target.value }))} placeholder="hr@example.com" /></div>
        </div>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>Save settings</Button>
      </CardContent>
    </Card>
  );
}
