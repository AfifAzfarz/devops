import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authApi } from '@/api/auth';
import toast from '@/lib/toast';

/** One-time setup link emailed to a hired applicant. */
export function SetupPasswordPage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      toast.error('Passwords do not match');
      return;
    }
    try {
      setBusy(true);
      await authApi.resetPassword(token, email, password);
      toast.success('Password set — sign in to continue');
      navigate('/login');
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Could not set the password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Set up your account</h2>
        <p className="mt-1 text-sm text-muted-foreground">Choose your password for {email}.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="setup-password">New password</Label>
        <Input id="setup-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoFocus />
      </div>
      <div className="space-y-2">
        <Label htmlFor="setup-confirm">Confirm password</Label>
        <Input id="setup-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat password" />
      </div>
      <Button type="submit" className="w-full" disabled={busy || !email || !token}>
        {busy ? 'Saving…' : 'Set password'}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        <Link to="/login" className="text-primary hover:underline">Back to sign in</Link>
      </p>
    </form>
  );
}
