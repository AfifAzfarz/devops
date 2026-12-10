import React, { useState, useEffect } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import toast from '@/lib/toast';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FormDialog } from '@/components/ui/form-dialog';
import { FormField } from '@/components/ui/form-field';
import { FormGrid } from '@/components/ui/form-grid';
import { RichListBox } from '@/components/ui/rich-listbox';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { DatePicker } from '@/components/ui/date-picker';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import apiClient from '@/api/client';
import { toLocalDateStr } from '@/lib/utils';
import type { Project } from '@/types';

interface ProjectFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: Project;
  onSubmit: (data: Partial<Project>) => Promise<void>;
  onCancel: () => void;
  isLoading?: boolean;
}

interface UserOption {
  id: number;
  name: string;
  email: string;
}

export function ProjectForm({ open, onOpenChange, project, onSubmit, onCancel, isLoading }: ProjectFormProps) {
  const { user } = useAuth();
  // Status and priority come from master data rather than a literal list, so
  // the form cannot offer a value the list or the filter does not know about.
  const { data: statusData } = useReferenceData('status_project');
  const projectStatuses = toSelectOptions(statusData);
  const { data: priorityData } = useReferenceData('project_priority');
  const projectPriorities = toSelectOptions(priorityData);
  const [name, setName] = useState(project?.name || '');
  const [description, setDescription] = useState(project?.description || '');
  const [status, setStatus] = useState(project?.status || 'planning');
  const [priority, setPriority] = useState(project?.priority || 'medium');
  // URL fields are commented out in the JSX below — the state stays so the
  // values survive a hidden-field round-trip without being cleared.
  const [repositoryUrl] = useState(project?.repositoryUrl || '');
  const [documentationUrl] = useState(project?.documentationUrl || '');
  const [ownerId, setOwnerId] = useState<string>(project?.ownerId?.toString() || user?.id?.toString() || '');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  // Internal projects are the same record with a tag. They additionally carry
  // a vendor and a scope of work; everything else is shared.
  const [isInternal, setIsInternal] = useState(project?.isInternal ?? false);
  const [vendorId, setVendorId] = useState('');
  const [scopeOfWork, setScopeOfWork] = useState('');
  const [vendors, setVendors] = useState<{ id: number; name: string; email?: string | null }[]>([]);
  const [logoUrl, setLogoUrl] = useState(project?.logoUrl || '');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const uploadLogo = async (file: File) => {
    setUploadingLogo(true);
    try {
      const form = new FormData();
      form.append('logo', file);
      const res = await apiClient.post('/upload/project-logo', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setLogoUrl(res.data.data.url);
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to upload logo');
    } finally {
      setUploadingLogo(false);
    }
  };

  useEffect(() => {
    if (!isInternal || vendors.length > 0) return;
    apiClient
      .get('/vendors', { params: { limit: 500 } })
      .then((res) => setVendors(res.data.data ?? []))
      .catch(() => undefined);
  }, [isInternal, vendors.length]);

  // Commercial block: without-tax + tax, with the total derived (read-only).
  const [valueWithoutTax, setValueWithoutTax] = useState(
    project?.valueWithoutTax != null ? String(Number(project.valueWithoutTax)) : ''
  );
  const [taxAmount, setTaxAmount] = useState(
    project?.taxAmount != null ? String(Number(project.taxAmount)) : ''
  );
  const [hasWarranty, setHasWarranty] = useState(project?.hasWarranty ?? false);
  const [warrantyMonths, setWarrantyMonths] = useState(
    project?.warrantyMonths != null ? String(project.warrantyMonths) : ''
  );
  const [startDate, setStartDate] = useState(
    project?.startDate ? toLocalDateStr(new Date(project.startDate)) : ''
  );
  const [endDate, setEndDate] = useState(
    project?.expectedEndDate ? toLocalDateStr(new Date(project.expectedEndDate)) : ''
  );

  // Duration in months, derived from the dates: whole months between start
  // and end, counting a partial month as one (13 Mar → 13 Jun = 3).
  const durationMonths = (() => {
    if (!startDate || !endDate) return null;
    const start = new Date(startDate + 'T00:00:00');
    const end = new Date(endDate + 'T00:00:00');
    if (end <= start) return null;
    let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    if (end.getDate() > start.getDate()) months += 1;
    return months;
  })();

  const valueWithoutTaxNum = Number(valueWithoutTax || 0);
  const taxNum = Number(taxAmount || 0);
  const valueWithTax = valueWithoutTaxNum + taxNum;

  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const response = await apiClient.get('/admin/users/list');
        setUsers(response.data.data || []);
      } catch (error) {
        console.error('Failed to fetch users:', error);
        // Fallback: use current user
        if (user) {
          setUsers([{ id: user.id, name: user.name, email: user.email }]);
        }
      } finally {
        setLoadingUsers(false);
      }
    };
    fetchUsers();
  }, [user]);

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = 'Name is required';
    if (name.trim().length < 2) newErrors.name = 'Name must be at least 2 characters';
    if (repositoryUrl && !/^https?:\/\/.+/.test(repositoryUrl)) {
      newErrors.repositoryUrl = 'Must be a valid URL';
    }
    if (documentationUrl && !/^https?:\/\/.+/.test(documentationUrl)) {
      newErrors.documentationUrl = 'Must be a valid URL';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    await onSubmit({
      name: name.trim(),
      description: description.trim() || null,
      status: status as any,
      priority: priority as any,
      isInternal,
      ...(isInternal
        ? {
            vendorId: vendorId ? Number(vendorId) : null,
            scopeOfWork: scopeOfWork.trim() || null,
          }
        : {}),
      repositoryUrl: repositoryUrl.trim() || null,
      documentationUrl: documentationUrl.trim() || null,
      logoUrl: logoUrl || null,
      ownerId: ownerId ? parseInt(ownerId, 10) : undefined,
      valueWithoutTax: valueWithoutTax === '' ? null : valueWithoutTaxNum,
      taxAmount: taxAmount === '' ? null : taxNum,
      hasWarranty,
      warrantyMonths: hasWarranty && warrantyMonths !== '' ? parseInt(warrantyMonths, 10) : null,
      startDate: startDate ? new Date(startDate + 'T00:00:00').toISOString() : null,
      expectedEndDate: endDate ? new Date(endDate + 'T00:00:00').toISOString() : null,
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={project ? 'Edit Project' : 'Create New Project'}
      description={project ? 'Update project details' : 'Fill in the details to create a new project'}
      maxWidth="xl"
      onSubmit={handleSubmit}
      onCancel={onCancel}
      submitLabel={project ? 'Update Project' : 'Create Project'}
      isSubmitting={isLoading}
    >
      <FormField label="Project Name" htmlFor="name" required error={errors.name || undefined}>
        <Input
          id="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors({ ...errors, name: '' });
          }}
          placeholder="e.g., E-Commerce Platform"
          className={errors.name ? 'border-destructive' : ''}
        />
      </FormField>

      <FormField label="Project Logo">
        <div className="flex items-center gap-3 rounded-md border dark:border-gray-600 border-dashed p-3">
          {logoUrl ? (
            <img src={logoUrl} alt="Project logo preview" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-xs text-muted-foreground">
              None
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <Input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadLogo(file);
              }}
              className="h-9 text-xs text-white file:bg-muted file:text-muted-foreground file:rounded file:px-2 file:py-1 file:text-xs hover:file:bg-muted/80"
            />
            <p className="text-[11px] text-muted-foreground">
              PNG, JPG, WebP or SVG · max 2MB. Shown as a soft overlapping image on the project card.
            </p>
          </div>
          {uploadingLogo && <span className="text-xs text-muted-foreground">Uploading…</span>}
          {logoUrl && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setLogoUrl('')}>
              Remove
            </Button>
          )}
        </div>
      </FormField>

      <FormField label="Description" htmlFor="description">
        <Textarea
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Brief description of the project"
          rows={3}
        />
      </FormField>

      <FormGrid>
        <FormField label="Project type">
          <Select value={isInternal ? 'internal' : 'external'} onValueChange={(v) => setIsInternal(v === 'internal')}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="external">External</SelectItem>
              <SelectItem value="internal">Internal</SelectItem>
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="Status">
          <Select value={status} onValueChange={(v) => setStatus(v as any)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projectStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label="Priority">
          <Select value={priority} onValueChange={(v) => setPriority(v as any)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projectPriorities.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </FormGrid>

      {isInternal && (
        <>
          <FormField label="Vendor">
            <RichListBox
              value={vendorId}
              onChange={setVendorId}
              placeholder="Select the executing vendor"
              searchPlaceholder="Search vendors…"
              emptyMessage="No vendors found."
              items={vendors.map((vendor) => ({
                value: String(vendor.id),
                label: vendor.name,
                description: vendor.email || undefined,
              }))}
            />
          </FormField>
          <FormField label="Scope of Work">
            <Textarea
              value={scopeOfWork}
              onChange={(e) => setScopeOfWork(e.target.value)}
              placeholder="e.g. Requirement Gathering, Development, Testing, QA/QC"
              rows={2}
            />
          </FormField>
        </>
      )}

      <FormGrid columns={3}>
        <FormField label="Start Date">
          <DatePicker value={startDate} onChange={setStartDate} placeholder="Select start" />
        </FormField>
        <FormField label="End Date">
          <DatePicker value={endDate} onChange={setEndDate} placeholder="Select end" />
        </FormField>
        <FormField label="Duration (months)">
          <Input value={durationMonths ?? ''} placeholder="—" readOnly disabled />
        </FormField>
      </FormGrid>

      <FormGrid>
        <FormField label="Project Value (without tax)">
          <Input
            type="number"
            min={0}
            step="any"
            value={valueWithoutTax}
            onChange={(e) => setValueWithoutTax(e.target.value)}
            placeholder="0.00"
          />
        </FormField>
        <FormField label="Tax">
          <Input
            type="number"
            min={0}
            step="any"
            value={taxAmount}
            onChange={(e) => setTaxAmount(e.target.value)}
            placeholder="0.00"
          />
        </FormField>
      </FormGrid>
      <FormField label="Total Project Value (with tax)">
        <Input
          value={valueWithTax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          readOnly
          disabled
        />
      </FormField>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Checkbox
            id="has-warranty"
            checked={hasWarranty}
            onCheckedChange={(checked) => {
              setHasWarranty(checked === true);
              if (checked !== true) setWarrantyMonths('');
            }}
          />
          <label htmlFor="has-warranty" className="text-sm font-medium leading-none dark:text-gray-400 text-gray-800">
            This project has a warranty period
          </label>
        </div>
        {hasWarranty && (
          <FormField label="Warranty Period (months)">
            <Input
              type="number"
              min={1}
              step="1"
              value={warrantyMonths}
              onChange={(e) => setWarrantyMonths(e.target.value)}
              placeholder="e.g., 12"
            />
          </FormField>
        )}
      </div>

      {/*
        Repository / Documentation URL fields — commented out for now.
        The state, validation and submit payload remain; restore these blocks
        to bring the fields back.
      */}
      {/*
      <FormField label="Repository URL" htmlFor="repo" error={errors.repositoryUrl || undefined}>
        <Input
          id="repo"
          value={repositoryUrl}
          onChange={(e) => {
            setRepositoryUrl(e.target.value);
            if (errors.repositoryUrl) setErrors({ ...errors, repositoryUrl: '' });
          }}
          placeholder="https://github.com/org/repo"
          className={errors.repositoryUrl ? 'border-destructive' : ''}
        />
      </FormField>

      <FormField label="Documentation URL" htmlFor="docs" error={errors.documentationUrl || undefined}>
        <Input
          id="docs"
          value={documentationUrl}
          onChange={(e) => {
            setDocumentationUrl(e.target.value);
            if (errors.documentationUrl) setErrors({ ...errors, documentationUrl: '' });
          }}
          placeholder="https://docs.example.com"
          className={errors.documentationUrl ? 'border-destructive' : ''}
        />
      </FormField>
      */}

      <FormField label="Project Owner">
        <Select value={ownerId} onValueChange={setOwnerId} disabled={loadingUsers}>
          <SelectTrigger>
            <SelectValue placeholder={loadingUsers ? "Loading users..." : "Select owner"} />
          </SelectTrigger>
          <SelectContent>
            {users.map((u) => (
              <SelectItem key={u.id} value={u.id.toString()}>
                <div className="flex items-center gap-2">
                  <UserAvatar user={u} size="sm" />
                  <span>{u.name}</span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </FormDialog>
  );
}
