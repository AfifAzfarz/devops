import { useState, useEffect } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  User,
  Bell,
  Shield,
  Save,
  Loader2,
  Check,
  Monitor,
  Sun,
  Moon,
  Mail,
  Calendar,
  Video,
  Eye,
  EyeOff,
  GraduationCap,
  Award,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { useSidebarCollapsed } from '@/hooks/useSidebarCollapsed';
import { profileApi } from '@/api/profile';
import { developmentApi, type DevelopmentRecord } from '@/api/development';
import { TrainingList, CertificationList } from '@/components/hr/DevelopmentLists';
import { MicrosoftIntegration } from '@/components/settings/MicrosoftIntegration';
import { playNotificationChime } from '@/shared/lib/notificationSound';
import { useNotifications } from '@/shared/notifications/NotificationProvider';
import { cn, formatDate } from '@/lib/utils';
import toast from '@/lib/toast';
import * as notificationsApi from '@/api/notifications';

// ── Settings storage helpers ──────────────────────────────────────────────────
const SETTINGS_KEY = 'devops-platform-settings';

interface SettingsData {
  notifications: {
    email: boolean;
    inApp: boolean;
    sound: boolean;
  };
  appearance: {
    theme: 'light' | 'dark' | 'system';
    language: string;
    timezone: string;
  };
}

const defaultSettings: SettingsData = {
  notifications: {
    email: true,
    inApp: true,
    sound: true,
  },
  appearance: {
    theme: 'system',
    language: 'en',
    timezone: 'UTC',
  },
};

function loadSettings(): SettingsData {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...defaultSettings,
        ...parsed,
        notifications: { ...defaultSettings.notifications, ...parsed.notifications },
        appearance: { ...defaultSettings.appearance, ...parsed.appearance },
      };
    }
  } catch {}
  return defaultSettings;
}

function saveSettings(settings: SettingsData) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/**
 * Password field with a reveal control.
 *
 * The eye controls only its own field, and is a `type="button"` so it never
 * submits the form it sits in. `aria-pressed` carries the state for a screen
 * reader; `tabIndex={-1}` keeps it out of the tab order ahead of the next
 * field, matching the login page.
 */
function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="relative">
      <Input
        id={id}
        type={revealed ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pr-10"
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setRevealed((v) => !v)}
        aria-label={revealed ? 'Hide password' : 'Show password'}
        aria-pressed={revealed}
        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
      >
        {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────
export function SettingsPage() {
  const { user, setUser, can } = useAuth();
  const { setTheme: setCurrentTheme } = useTheme();
  const { isCollapsed: sidebarCollapsed, setCollapsed: setSidebarCollapsed } =
    useSidebarCollapsed();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Professional development. Loaded with the page rather than when the tab is
  // opened, so the tab can show how many claims are pending without a second
  // round trip.
  const { data: development, isLoading: developmentLoading } = useQuery<DevelopmentRecord>({
    queryKey: ['development', 'mine'],
    queryFn: developmentApi.getMine,
    enabled: can('hr.development.own'),
  });

  // ── Profile state ──────────────────────────────────────────────────────
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  useEffect(() => {
    if (user) {
      setName(user.name);
      setEmail(user.email);
    }
  }, [user]);

  const updateProfileMutation = useMutation({
    mutationFn: profileApi.updateProfile,
    onSuccess: (response) => {
      setUser(response.data);
      toast.success('Profile updated successfully');
    },
    onError: () => {
      toast.error('Failed to update profile');
    },
  });

  const updatePasswordMutation = useMutation({
    mutationFn: profileApi.updatePassword,
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated successfully');
    },
    onError: () => {
      toast.error('Failed to update password');
    },
  });

  const handleUpdateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfileMutation.mutate({ name, email });
  };

  const handleUpdatePassword = (e: React.FormEvent) => {
    e.preventDefault();

    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    updatePasswordMutation.mutate({
      current_password: currentPassword,
      password: newPassword,
      password_confirmation: confirmPassword,
    });
  };

  const userInitials = user?.name
    ?.split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'U';

  // Load persisted settings
  const [settings, setSettings] = useState<SettingsData>(loadSettings);

  // Load notification preferences from backend on mount
  useEffect(() => {
    notificationsApi.getPreferences()
      .then((backendPrefs) => {
        setSettings((prev) => ({
          ...prev,
          notifications: {
            email: backendPrefs.email,
            inApp: backendPrefs.inApp,
            sound: backendPrefs.sound,
          },
        }));
      })
      .catch(() => {
        // Backend unavailable, keep localStorage settings
      });
  }, []);

  const { previewNotification } = useNotifications();

  const updateNotification = (key: keyof SettingsData['notifications'], value: boolean) => {
    setSettings((prev) => ({
      ...prev,
      notifications: { ...prev.notifications, [key]: value },
    }));
  };

  const setTheme = (theme: 'light' | 'dark' | 'system') => {
    setSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, theme },
    }));
    setCurrentTheme(theme);
  };

  const setLanguage = (language: string) => {
    setSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, language },
    }));
  };

  const setTimezone = (timezone: string) => {
    setSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, timezone },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // Save to localStorage (appearance settings)
      saveSettings(settings);
      // Save notification preferences to backend
      await notificationsApi.updatePreferences(settings.notifications);
      setSaved(true);
      toast.success('Settings saved successfully');
      setTimeout(() => setSaved(false), 2000);
    } catch {
      toast.error('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const themeOptions = [
    { value: 'light' as const, label: 'Light', icon: Sun },
    { value: 'dark' as const, label: 'Dark', icon: Moon },
    { value: 'system' as const, label: 'System', icon: Monitor },
  ];

  const msQuery = new URLSearchParams(window.location.search).get('msconnect');

  // `?tab=security` opens that section directly; anything unrecognised falls
  // back to the profile rather than rendering an empty panel. Appearance was
  // folded into General, so a link saved against the old tab is redirected
  // there instead of landing on a panel that no longer exists.
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    const known = ['profile', 'general', 'notifications', 'training', 'certifications', 'microsoft'];
    const normalised =
      requested === 'appearance' ? 'general' : requested;
    return normalised && known.includes(normalised) ? normalised : 'profile';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (tab === 'profile') params.delete('tab');
    else params.set('tab', tab);
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [tab]);

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold">Digital Me</h1>
        <p className="text-muted-foreground">
          Your profile, sign-in security, notification preferences and connected apps.
        </p>
      </div>

      {/* Tabs are URL-synced so a link can point at one section, and a reload
          keeps the tab you were reading. */}
      <Tabs value={tab} onValueChange={setTab} className="space-y-6">
        <TabsList>
          <TabsTrigger value="profile" className="gap-2">
            <User className="h-4 w-4" />
            Profile
          </TabsTrigger>
          <TabsTrigger value="general" className="gap-2">
            <User className="h-4 w-4" />
            General
          </TabsTrigger>
          <TabsTrigger value="notifications" className="gap-2">
            <Bell className="h-4 w-4" />
            Notifications
          </TabsTrigger>
          {can('hr.development.own') && (
            <>
              <TabsTrigger value="training" className="gap-2">
                <GraduationCap className="h-4 w-4" />
                Training
              </TabsTrigger>
              <TabsTrigger value="certifications" className="gap-2">
                <Award className="h-4 w-4" />
                Certifications
              </TabsTrigger>
            </>
          )}
          <TabsTrigger value="microsoft" className="gap-2">
            <Video className="h-4 w-4" />
            Microsoft Teams
          </TabsTrigger>
        </TabsList>

        {/* ── Profile tab ─────────────────────────────────────────────── */}
        <TabsContent value="profile" className="space-y-6">
          {/* User Info Card */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground text-xl font-bold">
                  {userInitials}
                </div>
                <div>
                  <CardTitle>{user?.name}</CardTitle>
                  <CardDescription>{user?.email}</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm">{user?.email}</span>
              </div>
              <div className="flex items-center gap-3">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm">
                  Member since {user?.createdAt ? formatDate(user.createdAt) : 'Unknown'}
                </span>
              </div>
              {user?.roles && user.roles.length > 0 && (
                <div className="flex items-start gap-3">
                  <Shield className="h-4 w-4 text-muted-foreground mt-0.5" />
                  <div className="flex flex-wrap gap-2">
                    {user.roles.map((role) => (
                      <Badge key={typeof role === 'string' ? role : role.id} variant="secondary">
                        {typeof role === 'string' ? role : role.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Edit Profile */}
          <Card>
            <CardHeader>
              <CardTitle>Edit Profile</CardTitle>
              <CardDescription>Update your personal information</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleUpdateProfile} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Full Name</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Your email"
                  />
                </div>
                <Button type="submit" disabled={updateProfileMutation.isPending}>
                  {updateProfileMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Save Changes
                    </>
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Change Password */}
          <Card>
            <CardHeader>
              <CardTitle>Change Password</CardTitle>
              <CardDescription>Update your password to keep your account secure</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleUpdatePassword} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="currentPassword">Current Password</Label>
                  <PasswordInput
                    id="currentPassword"
                    value={currentPassword}
                    onChange={setCurrentPassword}
                    placeholder="Enter current password"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="newPassword">New Password</Label>
                  <PasswordInput
                    id="newPassword"
                    value={newPassword}
                    onChange={setNewPassword}
                    placeholder="Enter new password"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">Confirm New Password</Label>
                  <PasswordInput
                    id="confirmPassword"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    placeholder="Confirm new password"
                  />
                </div>
                <Button type="submit" disabled={updatePasswordMutation.isPending}>
                  {updatePasswordMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Updating...
                    </>
                  ) : (
                    'Update Password'
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── General Settings ──────────────────────────────────────────── */}
        <TabsContent value="general" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Regional</CardTitle>
              <CardDescription>Language and timezone preferences</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="pref-language">Language</Label>
                  {/* The app's own Select, not a native <select>: the native
                      control ignores the design tokens and its popup is drawn
                      by the OS, which is why this was the one field on the
                      page that looked foreign. */}
                  <Select value={settings.appearance.language} onValueChange={setLanguage}>
                    <SelectTrigger id="pref-language">
                      <SelectValue placeholder="Choose a language" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">English</SelectItem>
                      <SelectItem value="ms">Bahasa Malaysia</SelectItem>
                      <SelectItem value="zh">中文</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pref-timezone">Timezone</Label>
                  <Select value={settings.appearance.timezone} onValueChange={setTimezone}>
                    <SelectTrigger id="pref-timezone">
                      <SelectValue placeholder="Choose a timezone" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="UTC">UTC</SelectItem>
                      <SelectItem value="Asia/Kuala_Lumpur">Asia/Kuala Lumpur (GMT+8)</SelectItem>
                      <SelectItem value="Asia/Singapore">Asia/Singapore (GMT+8)</SelectItem>
                      <SelectItem value="Asia/Tokyo">Asia/Tokyo (GMT+9)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ── Appearance — folded in here so General is the one place that
                 holds how the app looks and reads. ─────────────────────── */}
          <Card>
            <CardHeader>
              <CardTitle>Appearance</CardTitle>
              <CardDescription>Customize the look and feel</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-3">
                <Label>Theme</Label>
                <div className="grid grid-cols-3 gap-3">
                  {themeOptions.map(({ value, label, icon: Icon }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTheme(value)}
                      aria-pressed={settings.appearance.theme === value}
                      className={cn(
                        'flex flex-col items-center gap-2 rounded-lg border-2 p-4 transition-all hover:border-muted-foreground/30',
                        settings.appearance.theme === value
                          ? 'border-primary bg-primary/5 shadow-sm'
                          : 'border-transparent hover:bg-muted/50'
                      )}
                    >
                      <Icon className="h-6 w-6 text-muted-foreground" />
                      <span className="text-sm font-medium">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <Separator />
              {/* Written to localStorage through the same hook `AppLayout`
                  reads, so the sidebar folds immediately and stays folded on
                  the next visit. The top-bar toggle writes the same value. */}
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">Collapse sidebar</p>
                  <p className="text-xs text-muted-foreground">
                    Show the navigation as a narrow icon rail
                  </p>
                </div>
                <Switch
                  checked={sidebarCollapsed}
                  onCheckedChange={setSidebarCollapsed}
                  aria-label="Collapse sidebar"
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Notification Settings ─────────────────────────────────────── */}
        <TabsContent value="notifications" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Notification Preferences</CardTitle>
              <CardDescription>Choose how you want to be notified</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {([
                { key: 'email' as const, label: 'Email Notifications', desc: 'Also send an email when something needs your attention' },
                { key: 'inApp' as const, label: 'In-app Notifications', desc: 'Show notifications in the bell and on /notifications' },
                { key: 'sound' as const, label: 'Notification Sound', desc: 'Play a short chime when a notification arrives' },
              ]).map((item) => (
                <div key={item.key} className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">{item.label}</p>
                    <p className="text-xs text-muted-foreground">{item.desc}</p>
                  </div>
                  <Switch
                    checked={settings.notifications[item.key]}
                    onCheckedChange={(val) => updateNotification(item.key, val)}
                  />
                </div>
              ))}

              <div className="flex items-center justify-between rounded-md border border-dashed p-3 dark:border-gray-600">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">Preview a notification</p>
                  <p className="text-xs text-muted-foreground">
                    Shows the bottom-right popup (and the chime, if enabled)
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={previewNotification}>
                  <Bell className="mr-2 h-4 w-4" />
                  Preview
                </Button>
              </div>

              {/* Sound is synthesised in the browser, so this is the only way
                  to know it works without waiting for a real event. */}
              <div className="flex items-center justify-between rounded-md border dark:border-gray-600 border-dashed p-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">Test the chime</p>
                  <p className="text-xs text-muted-foreground">
                    Plays the notification sound once
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!settings.notifications.sound}
                  onClick={() => playNotificationChime()}
                >
                  <Bell className="mr-2 h-4 w-4" />
                  Play
                </Button>
              </div>

              {/* <Separator /> */}

              {/* <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    Export Weekly Report
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Download the current weekly report as PDF
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      const token = localStorage.getItem('token');
                      const res = await fetch('/api/notifications/weekly-report/pdf', {
                        headers: { Authorization: `Bearer ${token}` },
                      });
                      if (!res.ok) throw new Error('Failed to download');
                      const blob = await res.blob();
                      const url = window.URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `weekly-report-${new Date().toISOString().split('T')[0]}.pdf`;
                      document.body.appendChild(a);
                      a.click();
                      window.URL.revokeObjectURL(url);
                      a.remove();
                      toast.success('Weekly report downloaded');
                    } catch {
                      toast.error('Failed to download weekly report');
                    }
                  }}
                >
                  <Download className="mr-2 h-4 w-4" />
                  Download PDF
                </Button>
              </div> */}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Training ─────────────────────────────────────────────────── */}
        {can('hr.development.own') && (
          <TabsContent value="training" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Training</CardTitle>
                <CardDescription>
                  Record the courses and programmes you have attended. HR confirms each entry,
                  after which it counts towards your approved hours.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <TrainingList
                  trainings={development?.trainings ?? []}
                  scope="own"
                  userId={user?.id ?? 0}
                  canVerify={false}
                  canManage={false}
                  isLoading={developmentLoading}
                  invalidate={[['development', 'mine']]}
                />
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* ── Certifications ───────────────────────────────────────────── */}
        {can('hr.development.own') && (
          <TabsContent value="certifications" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Certifications</CardTitle>
                <CardDescription>
                  The credentials you hold, with expiry dates. HR confirms each entry before it
                  becomes part of your employee record.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CertificationList
                  certifications={development?.certifications ?? []}
                  scope="own"
                  userId={user?.id ?? 0}
                  canVerify={false}
                  canManage={false}
                  isLoading={developmentLoading}
                  invalidate={[['development', 'mine']]}
                />
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* ── Microsoft Teams integration ──────────────────────────────── */}
        <TabsContent value="microsoft" className="space-y-6">
          <MicrosoftIntegration canManageApp={can('admin.integration.manage')} />
          {msQuery && msQuery !== 'success' && (
            <Card className="border-destructive">
              <CardContent className="pt-6 text-sm text-destructive">
                Microsoft sign-in failed
                {msQuery === 'invalid_state' && ' (the link request expired — please try again)'}
                . Check the Entra ID app registration and redirect URI, then try connecting again.
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* ── Save Button ──────────────────────────────────────────────────── */}
      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving || saved}>
          {saving ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Saving...
            </>
          ) : saved ? (
            <>
              <Check className="mr-2 h-4 w-4" />
              Saved
            </>
          ) : (
            <>
              <Save className="mr-2 h-4 w-4" />
              Save Changes
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
