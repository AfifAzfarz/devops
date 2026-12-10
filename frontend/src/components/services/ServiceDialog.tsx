import { useState, useEffect } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
import apiClient from '@/api/client';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import toast from '@/lib/toast';

interface Service {
  id: number;
  projectId: number | string;
  environmentId?: number | null;
  infrastructureNodeId?: number | null;
  name: string;
  type: string;
  status: string;
  version?: string | null;
  port?: number | null;
  healthCheckUrl?: string | null;
  description?: string | null;
}

interface ServiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: number | string;
  environments?: { id: number; name: string }[];
  nodes?: { id: number; name: string }[];
  service?: Service | null;
  onSuccess?: () => void;
}

const emptyForm = {
  name: '',
  type: 'web',
  status: 'active',
  version: '',
  port: '',
  healthCheckUrl: '',
  description: '',
  environmentId: '',
  infrastructureNodeId: '',
};

export function ServiceDialog({
  open,
  onOpenChange,
  projectId,
  environments = [],
  nodes = [],
  service,
  onSuccess,
}: ServiceDialogProps) {
  // Service kinds and health states are master data, not page literals.
  const { data: typeData } = useReferenceData('service_type');
  const serviceTypes = toSelectOptions(typeData);
  const { data: statusData } = useReferenceData('status_service');
  const serviceStatuses = toSelectOptions(statusData);
  const [form, setForm] = useState(emptyForm);
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    if (service) {
      setForm({
        name: service.name || '',
        type: service.type || 'web',
        status: service.status || 'active',
        version: service.version || '',
        port: service.port?.toString() || '',
        healthCheckUrl: service.healthCheckUrl || '',
        description: service.description || '',
        environmentId: service.environmentId?.toString() || '',
        infrastructureNodeId: service.infrastructureNodeId?.toString() || '',
      });
    } else {
      setForm(emptyForm);
    }
  }, [service, open]);

  const handleSubmit = async () => {
    if (!form.name.trim()) {
      toast.error('Service name is required');
      return;
    }

    setIsPending(true);
    try {
      const payload: any = {
        projectId,
        name: form.name.trim(),
        type: form.type,
        status: form.status,
        version: form.version.trim() || null,
        port: form.port ? parseInt(form.port) : null,
        healthCheckUrl: form.healthCheckUrl.trim() || null,
        description: form.description.trim() || null,
        environmentId: form.environmentId ? parseInt(form.environmentId) : null,
        infrastructureNodeId: form.infrastructureNodeId ? parseInt(form.infrastructureNodeId) : null,
      };

      if (service) {
        await apiClient.put(`/services/${service.id}`, payload);
        toast.success('Service updated');
      } else {
        await apiClient.post('/services', payload);
        toast.success('Service added');
      }

      onOpenChange(false);
      onSuccess?.();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save service');
    } finally {
      setIsPending(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={service ? 'Edit Service' : 'Add Service'}
      description={service ? 'Update service details' : 'Add a new service to this project'}
      maxWidth="md"
      onSubmit={handleSubmit}
      submitLabel={service ? 'Update' : 'Add Service'}
      isSubmitting={isPending}
    >
      <FormField label="Service Name" required>
        <Input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="e.g., API Gateway"
        />
      </FormField>

      <FormGrid>
        <FormField label="Type">
          <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {serviceTypes.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Status">
          <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {serviceStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </FormGrid>

      <FormGrid>
        <FormField label="Version">
          <Input
            value={form.version}
            onChange={(e) => setForm({ ...form, version: e.target.value })}
            placeholder="e.g., v1.2.3"
          />
        </FormField>
        <FormField label="Port">
          <Input
            type="number"
            value={form.port}
            onChange={(e) => setForm({ ...form, port: e.target.value })}
            placeholder="e.g., 8080"
          />
        </FormField>
      </FormGrid>

      {environments.length > 0 && (
        <FormField label="Environment">
          <Select value={form.environmentId} onValueChange={(v) => setForm({ ...form, environmentId: v })}>
            <SelectTrigger>
              <SelectValue placeholder="Select environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">None</SelectItem>
              {environments.map((env) => (
                <SelectItem key={env.id} value={env.id.toString()}>
                  {env.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      {nodes.length > 0 && (
        <FormField label="Server">
          <Select value={form.infrastructureNodeId} onValueChange={(v) => setForm({ ...form, infrastructureNodeId: v })}>
            <SelectTrigger>
              <SelectValue placeholder="Select server" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">None</SelectItem>
              {nodes.map((node) => (
                <SelectItem key={node.id} value={node.id.toString()}>
                  {node.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      <FormField label="Health Check URL">
        <Input
          value={form.healthCheckUrl}
          onChange={(e) => setForm({ ...form, healthCheckUrl: e.target.value })}
          placeholder="https://example.com/health"
        />
      </FormField>

      <FormField label="Description">
        <Textarea
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Brief description of the service"
          rows={3}
        />
      </FormField>
    </FormDialog>
  );
}
