import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  BadgeCheck,
  Clock,
  ExternalLink,
  FileText,
  GraduationCap,
  Hourglass,
  Loader2,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/ui/form-dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import apiClient from '@/api/client';
import {
  developmentApi,
  type Certification,
  type CertificationInput,
  type DevelopmentStatus,
  type Training,
  type TrainingInput,
} from '@/api/development';
import { useReferenceData } from '@/hooks/useReferenceData';
import { cn, formatDate } from '@/lib/utils';
import toast from '@/lib/toast';

/**
 * The training and certification record.
 *
 * One component serves both surfaces:
 *
 *   Digital Me     — `userId` is the caller's own id (`scope="own"`). They
 *                    add, edit and delete their own claims.
 *   Employee page  — `scope="hr"`. The same list, plus the confirm/reject
 *                    controls and the ability to record something on the
 *                    person's behalf.
 *
 * A claim moves `pending → verified | rejected`. Only HR can move it, and the
 * server refuses edits to a verified row, so this component mirrors that:
 * the edit button is disabled rather than letting the save fail with a 409.
 */

/** Date + label for the four states, kept in one place for both lists. */
function StatusBadge({ status }: { status: DevelopmentStatus }) {
  if (status === 'verified') {
    return (
      <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
        <BadgeCheck className="h-3 w-3" />
        Verified
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive">
        <ShieldAlert className="h-3 w-3" />
        Rejected
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400">
      <Hourglass className="h-3 w-3" />
      Pending
    </Badge>
  );
}

/** `2026-03-01` → `1 Mar 2026`, without the timezone round-trip. */
function calendarDate(value: string | null): string {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return formatDate(`${value}T00:00:00.000Z`);
}

/** A certification that has already lapsed reads differently from an active one. */
function expiryState(certification: Certification): 'none' | 'active' | 'expiring' | 'expired' {
  if (!certification.expiresAt) return 'none';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(`${certification.expiresAt}T00:00:00`);
  if (expiry < today) return 'expired';
  const ninetyDays = 90 * 24 * 60 * 60 * 1000;
  return expiry.getTime() - today.getTime() <= ninetyDays ? 'expiring' : 'active';
}

/**
 * Open an uploaded file in a new tab.
 *
 * `/api/upload/file/...` sits behind `authenticate`, and a plain link in a new
 * tab sends no Authorization header — the request would be refused and nginx
 * would fall through to the SPA. The middleware also accepts `?token=`, which
 * is what this builds. It only ever points at the caller's own upload.
 */
function fileHref(url: string | null): string | undefined {
  if (!url) return undefined;
  const token = localStorage.getItem('token');
  if (!token) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}token=${encodeURIComponent(token)}`;
}

// ── Shared form field helpers ────────────────────────────────────────────────

function Field({ label, htmlFor, children, hint }: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-gray-500 dark:text-gray-400">
        {label}
      </Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Evidence upload.
 *
 * Reuses the generic uploader, which returns `/api/upload/file/...` — a route
 * that authenticates, so the URL is a reference rather than a public link. The
 * save only stores the URL and the original name; the bytes stay in uploads/.
 */
function useEvidenceUpload() {
  const [uploading, setUploading] = useState(false);

  const upload = async (file: File): Promise<{ url: string; name: string } | null> => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('files', file);
      formData.append('projectId', 'development');
      const res = await apiClient.post('/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const first = (res.data?.data ?? [])[0] as
        | { url: string; originalName: string }
        | undefined;
      if (!first) {
        toast.error('Upload failed');
        return null;
      }
      return { url: first.url, name: first.originalName };
    } catch {
      toast.error('Upload failed');
      return null;
    } finally {
      setUploading(false);
    }
  };

  return { upload, uploading };
}

// ── Training form ────────────────────────────────────────────────────────────

function TrainingDialog({
  open,
  onOpenChange,
  training,
  categories,
  onSave,
  saving,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null = create. */
  training: Training | null;
  categories: { value: string; label: string }[];
  onSave: (input: TrainingInput) => void;
  saving: boolean;
}) {
  const [title, setTitle] = useState(training?.title ?? '');
  const [provider, setProvider] = useState(training?.provider ?? '');
  const [category, setCategory] = useState(training?.category ?? '');
  const [completedAt, setCompletedAt] = useState(training?.completedAt ?? '');
  const [hours, setHours] = useState(training?.hours != null ? String(training.hours) : '');
  const [notes, setNotes] = useState(training?.notes ?? '');
  const [evidenceUrl, setEvidenceUrl] = useState(training?.evidenceUrl ?? '');
  const [evidenceName, setEvidenceName] = useState(training?.evidenceName ?? '');
  const { upload, uploading } = useEvidenceUpload();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !completedAt) {
      toast.error('A title and a completion date are required');
      return;
    }
    onSave({
      title: title.trim(),
      provider: provider.trim() || null,
      category: category || null,
      completedAt,
      hours: hours ? Number(hours) : null,
      evidenceUrl: evidenceUrl || null,
      evidenceName: evidenceName || null,
      notes: notes.trim() || null,
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={training ? 'Edit training' : 'Add training'}
      description="A course, workshop or programme you attended."
      onSubmit={submit}
      submitLabel={training ? 'Save changes' : 'Add training'}
      isSubmitting={saving}
      maxWidth="lg"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Course title" htmlFor="training-title">
            <Input
              id="training-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Advanced React Patterns"
            />
          </Field>
        </div>
        <Field label="Provider" htmlFor="training-provider">
          <Input
            id="training-provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            placeholder="e.g. Google, in-house"
          />
        </Field>
        <Field label="Category" htmlFor="training-category">
          <Select value={category || 'none'} onValueChange={(v) => setCategory(v === 'none' ? '' : v)}>
            <SelectTrigger id="training-category">
              <SelectValue placeholder="Not set" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not set</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Completed on" htmlFor="training-completed">
          <DatePicker value={completedAt} onChange={setCompletedAt} placeholder="Select date" />
        </Field>
        <Field label="Hours" htmlFor="training-hours" hint="Leave blank if you do not know.">
          <Input
            id="training-hours"
            type="number"
            min={0}
            step="0.5"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder="e.g. 16"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Certificate (optional)"
            hint="PDF or image. Only you and HR can open it."
          >
            <div className="flex items-center gap-2">
              <Input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                disabled={uploading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const result = await upload(file);
                  if (result) {
                    setEvidenceUrl(result.url);
                    setEvidenceName(result.name);
                  }
                  e.target.value = '';
                }}
              />
              {(uploading || evidenceUrl) && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {uploading ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> Uploading…
                    </>
                  ) : (
                    <>
                      <FileText className="h-3 w-3" />
                      {evidenceName || 'Attached'}
                    </>
                  )}
                </span>
              )}
            </div>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Notes" htmlFor="training-notes">
            <Textarea
              id="training-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What you covered, or anything HR should know."
              rows={3}
            />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}

// ── Certification form ───────────────────────────────────────────────────────

function CertificationDialog({
  open,
  onOpenChange,
  certification,
  kinds,
  onSave,
  saving,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  certification: Certification | null;
  kinds: { value: string; label: string }[];
  onSave: (input: CertificationInput) => void;
  saving: boolean;
}) {
  const [name, setName] = useState(certification?.name ?? '');
  const [issuer, setIssuer] = useState(certification?.issuer ?? '');
  const [kind, setKind] = useState(certification?.kind ?? '');
  const [credentialId, setCredentialId] = useState(certification?.credentialId ?? '');
  const [issuedAt, setIssuedAt] = useState(certification?.issuedAt ?? '');
  const [expiresAt, setExpiresAt] = useState(certification?.expiresAt ?? '');
  const [verifyUrl, setVerifyUrl] = useState(certification?.verifyUrl ?? '');
  const [notes, setNotes] = useState(certification?.notes ?? '');
  const [evidenceUrl, setEvidenceUrl] = useState(certification?.evidenceUrl ?? '');
  const [evidenceName, setEvidenceName] = useState(certification?.evidenceName ?? '');
  const { upload, uploading } = useEvidenceUpload();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !issuer.trim() || !issuedAt) {
      toast.error('A name, an issuer and an issue date are required');
      return;
    }
    if (expiresAt && expiresAt < issuedAt) {
      toast.error('The expiry date cannot be before the issue date');
      return;
    }
    onSave({
      name: name.trim(),
      issuer: issuer.trim(),
      kind: kind || null,
      credentialId: credentialId.trim() || null,
      issuedAt,
      expiresAt: expiresAt || null,
      verifyUrl: verifyUrl.trim() || null,
      evidenceUrl: evidenceUrl || null,
      evidenceName: evidenceName || null,
      notes: notes.trim() || null,
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={certification ? 'Edit certification' : 'Add certification'}
      description="A credential you hold, and when it lapses."
      onSubmit={submit}
      submitLabel={certification ? 'Save changes' : 'Add certification'}
      isSubmitting={saving}
      maxWidth="lg"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Certification name" htmlFor="cert-name">
            <Input
              id="cert-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. AWS Solutions Architect – Associate"
            />
          </Field>
        </div>
        <Field label="Issuing body" htmlFor="cert-issuer">
          <Input
            id="cert-issuer"
            value={issuer}
            onChange={(e) => setIssuer(e.target.value)}
            placeholder="e.g. Amazon Web Services"
          />
        </Field>
        <Field label="Type" htmlFor="cert-kind">
          <Select value={kind || 'none'} onValueChange={(v) => setKind(v === 'none' ? '' : v)}>
            <SelectTrigger id="cert-kind">
              <SelectValue placeholder="Not set" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not set</SelectItem>
              {kinds.map((k) => (
                <SelectItem key={k.value} value={k.value}>
                  {k.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Credential ID" htmlFor="cert-credential">
          <Input
            id="cert-credential"
            value={credentialId}
            onChange={(e) => setCredentialId(e.target.value)}
            placeholder="As printed on the certificate"
          />
        </Field>
        <Field label="Issued on" htmlFor="cert-issued">
          <DatePicker value={issuedAt} onChange={setIssuedAt} placeholder="Select date" />
        </Field>
        <Field
          label="Expires on"
          hint="Leave blank for a credential that never expires."
        >
          <DatePicker value={expiresAt} onChange={setExpiresAt} placeholder="No expiry" />
        </Field>
        <Field label="Verification link" htmlFor="cert-verify">
          <Input
            id="cert-verify"
            value={verifyUrl}
            onChange={(e) => setVerifyUrl(e.target.value)}
            placeholder="https://…"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Certificate (optional)" hint="PDF or image. Only you and HR can open it.">
            <div className="flex items-center gap-2">
              <Input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                disabled={uploading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const result = await upload(file);
                  if (result) {
                    setEvidenceUrl(result.url);
                    setEvidenceName(result.name);
                  }
                  e.target.value = '';
                }}
              />
              {(uploading || evidenceUrl) && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {uploading ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> Uploading…
                    </>
                  ) : (
                    <>
                      <FileText className="h-3 w-3" />
                      {evidenceName || 'Attached'}
                    </>
                  )}
                </span>
              )}
            </div>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Notes" htmlFor="cert-notes">
            <Textarea
              id="cert-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}

// ── Review dialog (HR) ───────────────────────────────────────────────────────

function ReviewDialog({
  open,
  onOpenChange,
  target,
  onConfirm,
  saving,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: { kind: 'training' | 'certification'; id: number; label: string } | null;
  onConfirm: (status: DevelopmentStatus, note: string | null) => void;
  saving: boolean;
}) {
  const [note, setNote] = useState('');

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setNote('');
        onOpenChange(next);
      }}
      title="Confirm this claim"
      description={
        target
          ? `You are reviewing "${target.label}". A verification is recorded against your name.`
          : undefined
      }
      maxWidth="sm"
      hideFooter
    >
      <Field label="Note to the employee" hint="Required when rejecting, optional when verifying.">
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Certificate is missing the completion date."
          rows={3}
        />
      </Field>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={saving || !note.trim()}
          onClick={() => onConfirm('rejected', note.trim())}
        >
          Reject
        </Button>
        <Button
          type="button"
          disabled={saving}
          onClick={() => onConfirm('verified', note.trim() || null)}
        >
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Verify
        </Button>
      </div>
    </FormDialog>
  );
}

// ── Year / quarter roll-up ───────────────────────────────────────────────────

interface QuarterStat {
  quarter: number;
  /** Hours from every entry that has not been rejected — what was declared. */
  applied: number;
  /** Hours from entries HR has verified — what has been counted. */
  approved: number;
  entries: number;
}

interface YearBook {
  year: number;
  quarters: Record<number, QuarterStat>;
  applied: number;
  approved: number;
  entries: number;
}

/**
 * Quarter a calendar date falls in, 1–4.
 *
 * Read off the string rather than through `new Date()`: these are `@db.Date`
 * values that arrive as `YYYY-MM-DD`, and constructing a Date to read it back
 * reintroduces the timezone problem the server comment on `workDate` warns
 * about.
 */
function quarterOf(date: string): number {
  const month = Number(date.slice(5, 7));
  return Math.floor((month - 1) / 3) + 1;
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** Charts are unreadable on a non-finite number, so guard the inputs. */
function roundHours(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Roll training up by year and quarter.
 *
 * An entry with no `hours` contributes to the entry count but not to either
 * total — "3 courses, 0 hours" is honest, whereas counting it as 0h would read
 * as "attended nothing".
 *
 * Rejected entries are excluded from `applied`: they were refused, so they are
 * neither pending work nor counted work. Pending ones are included in
 * `applied`, which is the number the person wants to see rise.
 */
function rollUp(trainings: Training[]): YearBook[] {
  const books = new Map<number, YearBook>();

  for (const row of trainings) {
    if (row.status === 'rejected') continue;
    const year = yearOf(row.completedAt);
    const quarter = quarterOf(row.completedAt);
    const hours = row.hours ?? 0;

    const book =
      books.get(year) ??
      ({
        year,
        quarters: {
          1: { quarter: 1, applied: 0, approved: 0, entries: 0 },
          2: { quarter: 2, applied: 0, approved: 0, entries: 0 },
          3: { quarter: 3, applied: 0, approved: 0, entries: 0 },
          4: { quarter: 4, applied: 0, approved: 0, entries: 0 },
        },
        applied: 0,
        approved: 0,
        entries: 0,
      } satisfies YearBook);

    const q = book.quarters[quarter];
    q.entries += 1;
    q.applied += hours;
    if (row.status === 'verified') q.approved += hours;

    book.entries += 1;
    book.applied += hours;
    if (row.status === 'verified') book.approved += hours;

    books.set(year, book);
  }

  return [...books.values()].sort((a, b) => b.year - a.year);
}

const QUARTER_LABEL: Record<number, string> = {
  1: 'Q1',
  2: 'Q2',
  3: 'Q3',
  4: 'Q4',
};

/** A small paired bar: applied behind, approved in front. */
function HoursMeter({ applied, approved }: { applied: number; approved: number }) {
  if (applied <= 0) {
    return <div className="h-1.5 w-full rounded-full bg-muted" />;
  }
  const approvedWidth = Math.min(100, (approved / applied) * 100);
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
      <div
        className="h-full rounded-full bg-emerald-500"
        style={{ width: `${approvedWidth}%` }}
      />
    </div>
  );
}

/**
 * The year heading, with the totals this page is really about.
 *
 * "Applied" is everything the person put forward in that year (pending and
 * verified); "approved" is the subset HR has confirmed. Showing both, rather
 * than one number, is what makes a gap between them legible as work still
 * waiting rather than an error.
 */
function YearSummary({ book }: { book: YearBook }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <span className="text-lg font-semibold tabular-nums">{book.year}</span>
      <span className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{roundHours(book.applied)}h</span> applied
      </span>
      <span className="text-xs text-muted-foreground">
        <span className="font-medium text-emerald-600 dark:text-emerald-400">
          {roundHours(book.approved)}h
        </span>{' '}
        approved
      </span>
      <span className="text-xs text-muted-foreground">
        {book.entries} entr{book.entries === 1 ? 'y' : 'ies'}
      </span>
    </div>
  );
}

// ── The lists ────────────────────────────────────────────────────────────────

/** Props shared by both lists — they differ only in which record they show. */
interface BaseListProps {
  scope: 'own' | 'hr';
  /** The owner of the record; HR writes go to this id. */
  userId: number;
  canVerify: boolean;
  canManage: boolean;
  /** Query keys to invalidate after a write. */
  invalidate: string[][];
  /** Shown above the list when HR has claims waiting. */
  pendingCount?: number;
}

type Reviewing = { kind: 'training' | 'certification'; id: number; label: string } | null;

// ── Training ─────────────────────────────────────────────────────────────────

export interface TrainingListProps extends BaseListProps {
  trainings: Training[];
  isLoading?: boolean;
}

/**
 * Training, grouped by year.
 *
 * The year selector defaults to the current one, but the summary strip above
 * the list always reports the *whole* record so nobody has to click through
 * every year to see their total. Selecting a year narrows the list and the
 * quarter breakdown beneath it.
 */
export function TrainingList({
  trainings,
  scope,
  userId,
  canVerify,
  canManage,
  invalidate,
  isLoading = false,
  pendingCount = 0,
}: TrainingListProps) {
  const queryClient = useQueryClient();
  const { data: categories = [] } = useReferenceData('training_category');

  const [dialog, setDialog] = useState<{ open: boolean; row: Training | null }>({
    open: false,
    row: null,
  });
  const [deleting, setDeleting] = useState<Training | null>(null);
  const [reviewing, setReviewing] = useState<Reviewing>(null);

  const books = useMemo(() => rollUp(trainings), [trainings]);
  // Computed once, not on every render — `new Date()` in a render body makes
  // the component's output depend on when it happened to re-render.
  const thisYear = useMemo(() => new Date().getFullYear(), []);
  const currentQuarter = useMemo(
    () => Math.floor(new Date().getMonth() / 3) + 1,
    []
  );
  const [year, setYear] = useState(thisYear);

  // The selected year is what the user asked for, so it is used as-is even
  // when nothing is recorded in it — an invoice year with no training yet
  // should show an empty state, not silently jump to a different year. The
  // current year is always in `yearOptions`, so this can never point at a
  // value the Select cannot show.
  const activeYear = year;
  const book = books.find((b) => b.year === activeYear);

  const yearOptions = useMemo(() => {
    const years = new Set(books.map((b) => b.year));
    // Always offer the current year, so an entry can be added to it even
    // before there is anything to chart.
    years.add(thisYear);
    return [...years].sort((a, b) => b - a);
  }, [books, thisYear]);

  const totals = useMemo(
    () =>
      books.reduce(
        (acc, b) => ({ applied: acc.applied + b.applied, approved: acc.approved + b.approved }),
        { applied: 0, approved: 0 }
      ),
    [books]
  );

  const rows = useMemo(
    () => trainings.filter((t) => yearOf(t.completedAt) === activeYear),
    [trainings, activeYear]
  );

  const canWriteOwn = scope === 'own' || canManage;

  const refresh = () =>
    Promise.all(invalidate.map((key) => queryClient.invalidateQueries({ queryKey: key })));

  const saveMutation = useMutation({
    mutationFn: (input: TrainingInput) => {
      if (scope === 'hr' && !dialog.row) return developmentApi.addTrainingForUser(userId, input);
      if (dialog.row) return developmentApi.updateTraining(dialog.row.id, input);
      return developmentApi.createTraining(input);
    },
    onSuccess: async () => {
      await refresh();
      setDialog({ open: false, row: null });
      toast.success(dialog.row ? 'Training updated' : 'Training added');
    },
    onError: (err: any) =>
      toast.error(err?.response?.data?.error || 'Could not save the training entry'),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!deleting) return;
      return scope === 'hr'
        ? developmentApi.removeTraining(deleting.id)
        : developmentApi.deleteTraining(deleting.id);
    },
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
      toast.success('Removed');
    },
    onError: (err: any) => toast.error(err?.response?.data?.error || 'Could not remove the entry'),
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ status, note }: { status: DevelopmentStatus; note: string | null }) => {
      if (!reviewing || reviewing.kind !== 'training') return;
      return developmentApi.reviewTraining(reviewing.id, status, note);
    },
    onSuccess: async () => {
      await refresh();
      setReviewing(null);
      toast.success('Review saved');
    },
    onError: (err: any) => toast.error(err?.response?.data?.error || 'Could not save the review'),
  });

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading training…</p>;
  }

  return (
    <div className="space-y-4">
      {scope === 'hr' && pendingCount > 0 && canVerify && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <Hourglass className="h-3.5 w-3.5" />
          {pendingCount} claim{pendingCount === 1 ? '' : 's'} waiting for review.
        </div>
      )}

      {/* ── All-time totals ───────────────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="flex flex-wrap gap-6">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Total applied
            </p>
            <p className="text-2xl font-semibold tabular-nums">{roundHours(totals.applied)}h</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Total approved
            </p>
            <p className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {roundHours(totals.approved)}h
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="training-year" className="text-xs text-muted-foreground">
            Year
          </Label>
          <Select value={String(activeYear)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger id="training-year" className="h-8 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {yearOptions.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ── Quarter breakdown ─────────────────────────────────────────── */}
      <div className="rounded-lg border border-border/60 p-3 dark:border-gray-700">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold">{activeYear} by quarter</p>
            <p className="text-[11px] text-muted-foreground">
              Applied is everything put forward; approved is what HR has confirmed.
            </p>
          </div>
          {book && <YearSummary book={book} />}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[1, 2, 3, 4].map((q) => {
            const stat = book?.quarters[q];
            const applied = stat?.applied ?? 0;
            const approved = stat?.approved ?? 0;
            // Quarters that have not happened yet are dimmed rather than drawn
            // identically to a past quarter that simply had no training — an
            // empty future quarter is not a data point.
            const isCurrent = activeYear === thisYear && q === currentQuarter;
            const isFuture = activeYear > thisYear || (activeYear === thisYear && q > currentQuarter);
            return (
              <div
                key={q}
                className={cn(
                  'space-y-1.5 rounded-md border px-2.5 py-2',
                  isCurrent ? 'border-primary/50 bg-primary/5' : 'border-border/40',
                  isFuture && 'opacity-50'
                )}
              >
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold">
                    {QUARTER_LABEL[q]}
                    {isCurrent && (
                      <span className="ml-1 text-[10px] font-normal text-primary">now</span>
                    )}
                  </span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {stat?.entries ?? 0} entr{(stat?.entries ?? 0) === 1 ? 'y' : 'ies'}
                  </span>
                </div>
                <HoursMeter applied={applied} approved={approved} />
                <div className="flex items-baseline justify-between text-[11px] tabular-nums">
                  <span className="text-muted-foreground">{roundHours(applied)}h applied</span>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {roundHours(approved)}h
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Entries for the selected year ─────────────────────────────── */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <GraduationCap className="h-4 w-4" />
            {activeYear} training
          </h3>
          <p className="text-xs text-muted-foreground">
            Courses, workshops and programmes {scope === 'own' ? 'you attended' : 'they attended'}.
          </p>
        </div>
        {canWriteOwn && (
          <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, row: null })}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add training
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border dark:border-gray-700 border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
          Nothing recorded for {activeYear}.
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="rounded-lg border border-border/60 px-3 py-2.5 dark:border-gray-700"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">{row.title}</p>
                    <StatusBadge status={row.status} />
                    <span className="text-[10px] text-muted-foreground">
                      {QUARTER_LABEL[quarterOf(row.completedAt)]}
                    </span>
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    {row.provider && <span>{row.provider}</span>}
                    {row.category && (
                      <span className="uppercase tracking-wide">
                        {row.category.replace(/_/g, ' ')}
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {calendarDate(row.completedAt)}
                      {row.hours != null && ` · ${row.hours}h`}
                    </span>
                  </p>
                  {row.reviewNote && (
                    <p
                      className={cn(
                        'mt-1 text-[11px]',
                        row.status === 'rejected' ? 'text-destructive' : 'text-muted-foreground'
                      )}
                    >
                      HR: {row.reviewNote}
                    </p>
                  )}
                  {row.verifiedBy && row.status === 'verified' && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Verified by {row.verifiedBy.name}
                      {row.verifiedAt ? ` on ${formatDate(row.verifiedAt)}` : ''}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {row.evidenceUrl && (
                    <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
                      <a
                        href={fileHref(row.evidenceUrl)}
                        target="_blank"
                        rel="noreferrer"
                        title={row.evidenceName || 'Open certificate'}
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                  {scope === 'hr' && canVerify && row.status !== 'verified' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => setReviewing({ kind: 'training', id: row.id, label: row.title })}
                    >
                      Review
                    </Button>
                  )}
                  {canWriteOwn && row.status !== 'verified' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      title="Edit"
                      onClick={() => setDialog({ open: true, row })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {(row.status !== 'verified' || (scope === 'hr' && canManage)) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive"
                      title="Remove"
                      onClick={() => setDeleting(row)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog.open && (
        <TrainingDialog
          key={dialog.row?.id ?? 'new'}
          open={dialog.open}
          onOpenChange={(open) => setDialog({ open, row: open ? dialog.row : null })}
          training={dialog.row}
          categories={categories.map((c) => ({ value: c.value, label: c.label }))}
          onSave={(input) => saveMutation.mutate(input)}
          saving={saveMutation.isPending}
        />
      )}

      <ReviewDialog
        open={reviewing != null}
        onOpenChange={(open) => !open && setReviewing(null)}
        target={reviewing}
        onConfirm={(status, note) => reviewMutation.mutate({ status, note })}
        saving={reviewMutation.isPending}
      />

      <ConfirmDialog
        open={deleting != null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Remove this entry?"
        description={deleting ? `"${deleting.title}" will be removed from the record.` : ''}
        confirmLabel="Remove"
        onConfirm={() => deleteMutation.mutate()}
        isConfirming={deleteMutation.isPending}
      />
    </div>
  );
}

// ── Certifications ───────────────────────────────────────────────────────────

export interface CertificationListProps extends BaseListProps {
  certifications: Certification[];
  isLoading?: boolean;
}

/**
 * Certifications, ordered by expiry rather than issue date.
 *
 * What a reader wants from this list is "which of these is about to lapse" —
 * a credential issued ten years ago and good forever does not belong above one
 * that expires next month. Expired entries sink to the bottom: they are still
 * on the record, but they are not something to act on.
 */
export function CertificationList({
  certifications,
  scope,
  userId,
  canVerify,
  canManage,
  invalidate,
  isLoading = false,
  pendingCount = 0,
}: CertificationListProps) {
  const queryClient = useQueryClient();
  const { data: kinds = [] } = useReferenceData('certification_kind');

  const [dialog, setDialog] = useState<{ open: boolean; row: Certification | null }>({
    open: false,
    row: null,
  });
  const [deleting, setDeleting] = useState<Certification | null>(null);
  const [reviewing, setReviewing] = useState<Reviewing>(null);

  const rows = useMemo(() => {
    const rank = { expiring: 0, active: 1, none: 2, expired: 3 } as const;
    return [...certifications].sort((a, b) => {
      const byState = rank[expiryState(a)] - rank[expiryState(b)];
      if (byState !== 0) return byState;
      // Within the same state, soonest expiry first; no-expiry entries sort
      // last among the active ones.
      if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
      if (a.expiresAt) return -1;
      if (b.expiresAt) return 1;
      return b.issuedAt.localeCompare(a.issuedAt);
    });
  }, [certifications]);

  const counts = useMemo(() => {
    let active = 0;
    let expiring = 0;
    let expired = 0;
    for (const row of certifications) {
      const state = expiryState(row);
      if (state === 'expired') expired += 1;
      else if (state === 'expiring') expiring += 1;
      else active += 1;
    }
    return { active, expiring, expired };
  }, [certifications]);

  const canWriteOwn = scope === 'own' || canManage;

  const refresh = () =>
    Promise.all(invalidate.map((key) => queryClient.invalidateQueries({ queryKey: key })));

  const saveMutation = useMutation({
    mutationFn: (input: CertificationInput) => {
      if (scope === 'hr' && !dialog.row) return developmentApi.addCertificationForUser(userId, input);
      if (dialog.row) return developmentApi.updateCertification(dialog.row.id, input);
      return developmentApi.createCertification(input);
    },
    onSuccess: async () => {
      await refresh();
      setDialog({ open: false, row: null });
      toast.success(dialog.row ? 'Certification updated' : 'Certification added');
    },
    onError: (err: any) =>
      toast.error(err?.response?.data?.error || 'Could not save the certification'),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!deleting) return;
      return scope === 'hr'
        ? developmentApi.removeCertification(deleting.id)
        : developmentApi.deleteCertification(deleting.id);
    },
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
      toast.success('Removed');
    },
    onError: (err: any) => toast.error(err?.response?.data?.error || 'Could not remove the entry'),
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ status, note }: { status: DevelopmentStatus; note: string | null }) => {
      if (!reviewing || reviewing.kind !== 'certification') return;
      return developmentApi.reviewCertification(reviewing.id, status, note);
    },
    onSuccess: async () => {
      await refresh();
      setReviewing(null);
      toast.success('Review saved');
    },
    onError: (err: any) => toast.error(err?.response?.data?.error || 'Could not save the review'),
  });

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading certifications…</p>;
  }

  return (
    <div className="space-y-4">
      {scope === 'hr' && pendingCount > 0 && canVerify && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <Hourglass className="h-3.5 w-3.5" />
          {pendingCount} claim{pendingCount === 1 ? '' : 's'} waiting for review.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4 text-xs">
          <span>
            <span className="font-semibold tabular-nums">{counts.active}</span>{' '}
            <span className="text-muted-foreground">current</span>
          </span>
          <span>
            <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {counts.expiring}
            </span>{' '}
            <span className="text-muted-foreground">expiring soon</span>
          </span>
          <span>
            <span className="font-semibold tabular-nums text-destructive">{counts.expired}</span>{' '}
            <span className="text-muted-foreground">expired</span>
          </span>
        </div>
        {canWriteOwn && (
          <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, row: null })}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add certification
          </Button>
        )}
      </div>

      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Award className="h-4 w-4" />
          Certifications
        </h3>
        <p className="text-xs text-muted-foreground">
          Credentials {scope === 'own' ? 'you hold' : 'they hold'}, soonest expiry first.
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border dark:border-gray-700 border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
          Nothing recorded yet.
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            const expiry = expiryState(row);
            return (
              <li
                key={row.id}
                className="rounded-lg border border-border/60 px-3 py-2.5 dark:border-gray-700"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium">{row.name}</p>
                      <StatusBadge status={row.status} />
                      {expiry === 'expired' && (
                        <Badge variant="destructive" className="text-[10px]">
                          Expired
                        </Badge>
                      )}
                      {expiry === 'expiring' && (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 text-[10px] text-amber-600 dark:text-amber-400"
                        >
                          Expires soon
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span>{row.issuer}</span>
                      {row.kind && (
                        <span className="uppercase tracking-wide">{row.kind.replace(/_/g, ' ')}</span>
                      )}
                      <span>Issued {calendarDate(row.issuedAt)}</span>
                      <span>
                        {row.expiresAt ? `Expires ${calendarDate(row.expiresAt)}` : 'No expiry'}
                      </span>
                      {row.credentialId && <span className="font-mono">{row.credentialId}</span>}
                    </p>
                    {row.reviewNote && (
                      <p
                        className={cn(
                          'mt-1 text-[11px]',
                          row.status === 'rejected' ? 'text-destructive' : 'text-muted-foreground'
                        )}
                      >
                        HR: {row.reviewNote}
                      </p>
                    )}
                    {row.verifiedBy && row.status === 'verified' && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Verified by {row.verifiedBy.name}
                        {row.verifiedAt ? ` on ${formatDate(row.verifiedAt)}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {row.evidenceUrl && (
                      <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
                        <a
                          href={fileHref(row.evidenceUrl)}
                          target="_blank"
                          rel="noreferrer"
                          title={row.evidenceName || 'Open certificate'}
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                    )}
                    {row.verifyUrl && (
                      <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
                        <a
                          href={row.verifyUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Open the issuer's verification page"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                    )}
                    {scope === 'hr' && canVerify && row.status !== 'verified' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        onClick={() =>
                          setReviewing({ kind: 'certification', id: row.id, label: row.name })
                        }
                      >
                        Review
                      </Button>
                    )}
                    {canWriteOwn && row.status !== 'verified' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        title="Edit"
                        onClick={() => setDialog({ open: true, row })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {(row.status !== 'verified' || (scope === 'hr' && canManage)) && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive"
                        title="Remove"
                        onClick={() => setDeleting(row)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog.open && (
        <CertificationDialog
          key={dialog.row?.id ?? 'new'}
          open={dialog.open}
          onOpenChange={(open) => setDialog({ open, row: open ? dialog.row : null })}
          certification={dialog.row}
          kinds={kinds.map((k) => ({ value: k.value, label: k.label }))}
          onSave={(input) => saveMutation.mutate(input)}
          saving={saveMutation.isPending}
        />
      )}

      <ReviewDialog
        open={reviewing != null}
        onOpenChange={(open) => !open && setReviewing(null)}
        target={reviewing}
        onConfirm={(status, note) => reviewMutation.mutate({ status, note })}
        saving={reviewMutation.isPending}
      />

      <ConfirmDialog
        open={deleting != null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Remove this entry?"
        description={deleting ? `"${deleting.name}" will be removed from the record.` : ''}
        confirmLabel="Remove"
        onConfirm={() => deleteMutation.mutate()}
        isConfirming={deleteMutation.isPending}
      />
    </div>
  );
}
