import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Turnstile } from '@marsidev/react-turnstile';
import { CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { careersApi, setCareersToken } from '@/api/careers';
import { sanitizeRichTextHtml } from '@/lib/sanitizeHtml';

function descriptionWithoutTitle(html: string | null, title: string): string {
  const clean = sanitizeRichTextHtml(html);
  const match = clean.match(/^<(h[1-4]|p)>([\s\S]*?)<\/\1>/i);
  if (!match) return clean;
  const text = match[2].replace(/<[^>]+>/g, '').trim();
  if (text.localeCompare(title.trim(), undefined, { sensitivity: 'accent' }) !== 0) return clean;
  return clean.slice(match[0].length).trim();
}

const errText = (error: any, fallback: string) =>
  error?.response?.data?.error || error?.response?.data?.message || fallback;

/** Public application: email+OTP identity, then CV and availability. */
export function CareersApplyPage() {
  const { publicId = '' } = useParams();
  const { data: config } = useQuery({ queryKey: ['careers-config'], queryFn: () => careersApi.config(), staleTime: 60_000 });
  const { data: job } = useQuery({
    queryKey: ['careers-job', publicId],
    queryFn: () => careersApi.getJob(publicId),
    enabled: !!publicId && !!config?.enabled,
    staleTime: 60_000,
  });

  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [verified, setVerified] = useState(false);
  const [requestCaptcha, setRequestCaptcha] = useState('');
  const [applyCaptcha, setApplyCaptcha] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [salary, setSalary] = useState('');
  const [startDate, setStartDate] = useState('');
  const [resume, setResume] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applicationNumber, setApplicationNumber] = useState<string | null>(null);

  const sendCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      setBusy(true);
      await careersApi.requestOtp(email, requestCaptcha);
      setCodeSent(true);
    } catch (err) {
      setError(errText(err, 'Could not send the code'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      setBusy(true);
      const result = await careersApi.confirmOtp(email, otp);
      setCareersToken(result.token);
      setVerified(true);
    } catch (err) {
      setError(errText(err, 'Could not verify the code'));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!resume) { setError('Please attach your résumé'); return; }
    try {
      setBusy(true);
      const form = new FormData();
      form.append('contactEmail', email);
      form.append('contactName', name);
      form.append('contactPhone', phone);
      form.append('expectedSalary', salary);
      form.append('earliestStartDate', startDate);
      form.append('turnstileToken', applyCaptcha);
      form.append('resume', resume);
      const result = await careersApi.apply(publicId, form);
      setApplicationNumber(result.applicationNumber);
    } catch (err) {
      setError(errText(err, 'Could not submit the application'));
    } finally {
      setBusy(false);
    }
  };

  if (!config?.enabled) return <Card className="mx-auto max-w-lg"><CardHeader><CardTitle>Careers portal unavailable</CardTitle></CardHeader></Card>;
  if (!job) return <p className="text-sm text-muted-foreground">Loading position…</p>;

  return (
    <section className="mx-auto max-w-2xl space-y-5">
      <div>
        <Link to="/careers" className="text-xs text-primary hover:underline">← All positions</Link>
        <h1 className="mt-2 text-2xl font-bold">{job.title}</h1>
        <p className="text-sm text-muted-foreground">{job.gradeCode ?? 'Ungraded'} · {job.division}</p>
        {job.closingDate && <p className="text-xs text-muted-foreground">Closes {new Date(job.closingDate).toLocaleDateString()}</p>}
      </div>

      <Card>
        <CardContent className="pt-6">
          <div
            className="text-sm [&_a]:text-primary [&_a]:underline"
            dangerouslySetInnerHTML={{ __html: descriptionWithoutTitle(job.descriptionHtml, job.title) }}
          />
        </CardContent>
      </Card>

      {applicationNumber ? (
        <Card className="border-green-600/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><CheckCircle2 className="h-4 w-4 text-green-600" />Application received</CardTitle>
            <CardDescription>Your reference is <strong>{applicationNumber}</strong>. HR will contact you if you move forward.</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          {error && (
            <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{error}</p>
          )}
          {!verified ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Verify your email</CardTitle>
            <CardDescription>We send a one-time code to the address you apply with.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={sendCode} className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="apply-email">Email *</Label>
                <Input id="apply-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
              </div>
              <Turnstile siteKey={config.turnstileSiteKey} onSuccess={setRequestCaptcha} onExpire={() => setRequestCaptcha('')} options={{ theme: 'auto' }} />
              <Button type="submit" disabled={busy || !requestCaptcha}>Send access code</Button>
            </form>
            {codeSent && (
              <form onSubmit={verify} className="space-y-3 border-t pt-4">
                <div className="space-y-2">
                  <Label htmlFor="apply-code">Access code</Label>
                  <Input id="apply-code" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" inputMode="numeric" />
                </div>
                <Button type="submit" variant="outline" disabled={busy || !otp}>Verify and continue</Button>
              </form>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your application</CardTitle>
            <CardDescription>Applying as {email}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="apply-name">Full name *</Label>
                  <Input id="apply-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name" required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="apply-phone">Phone</Label>
                  <Input id="apply-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="012-345 6789" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="apply-salary">Expected salary (MYR) *</Label>
                  <Input id="apply-salary" type="number" min={0} step="any" value={salary} onChange={(e) => setSalary(e.target.value)} placeholder="0.00" required />
                </div>
                <div className="space-y-2">
                  <Label>Earliest start date *</Label>
                  <DatePicker value={startDate} onChange={setStartDate} placeholder="Select a date" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="apply-resume">Résumé (PDF or Word, max 10 MB) *</Label>
                <Input id="apply-resume" type="file" accept=".pdf,.doc,.docx" onChange={(e) => setResume(e.target.files?.[0] ?? null)} />
              </div>
              <Turnstile siteKey={config.turnstileSiteKey} onSuccess={setApplyCaptcha} onExpire={() => setApplyCaptcha('')} options={{ theme: 'auto' }} />
              <Button type="submit" disabled={busy || !applyCaptcha || !startDate}>Submit application</Button>
            </form>
          </CardContent>
        </Card>
          )}
        </>
      )}
    </section>
  );
}
