import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormDialog } from '@/components/ui/form-dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { MultiSelect } from '@/components/ui/multi-select';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { Plus, Pencil, Trash2, Star } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { Can } from '@/components/Can';
import toast from '@/lib/toast';

interface Vendor {
  id: number;
  name: string;
  registrationNo?: string | null;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  bankName?: string | null;
  bankAccountNo?: string | null;
  taxId?: string | null;
  category?: string | null;
  businessNatures?: string[];
  companyType?: string | null;
  website?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
  rating?: number | null;
  isActive: boolean;
}

/**
 * Vendor lines of business. A supplier can operate in several at once, so this
 * is a multi-select rather than a single category — the single `category`
 * column remains for the short label used in lists.
 */
const BUSINESS_NATURE_OPTIONS = [
  'IT Hardware',
  'Software & Licensing',
  'Networking & Communications',
  'Cloud & Hosting',
  'Cybersecurity',
  'Maintenance & Support',
  'Professional Services',
  'Manpower & Outsourcing',
  'Office Supplies',
  'Furniture & Fittings',
  'Logistics & Delivery',
  'Construction & Renovation',
].map((value) => ({ label: value, value }));

const COMPANY_TYPES = [
  'Sdn Bhd',
  'Berhad',
  'Enterprise / Sole Proprietor',
  'Limited Liability Partnership (LLP)',
  'Partnership',
  'Foreign Company',
];

const PAYMENT_TERMS = ['Cash', 'COD', 'Net 15', 'Net 30', 'Net 45', 'Net 60'];

const NONE = 'none';

export function VendorManagementPage() {
  const [search, setSearch] = useState('');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);

  // Controlled fields (multi-select, selects, switch) live outside FormData.
  const [businessNatures, setBusinessNatures] = useState<string[]>([]);
  const [companyType, setCompanyType] = useState(NONE);
  const [paymentTerms, setPaymentTerms] = useState(NONE);
  const [rating, setRating] = useState('0');
  const [active, setActive] = useState(true);

  const queryClient = useQueryClient();
  const { can } = useAuth();

  const { data: vendors = [], isLoading } = useQuery({
    queryKey: ['vendors', search],
    queryFn: () => apiClient.get(`/vendors?search=${search}`).then((r) => r.data.data),
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => apiClient.post('/vendors', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      setIsDialogOpen(false);
      toast.success('Vendor created successfully');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Failed to create vendor'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => apiClient.put(`/vendors/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      setIsDialogOpen(false);
      setEditingVendor(null);
      toast.success('Vendor updated successfully');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Failed to update vendor'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/vendors/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      toast.success('Vendor deleted');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to delete vendor'),
  });

  /** Opens the dialog with every field seeded from the vendor (or blank). */
  const openVendorDialog = (vendor: Vendor | null) => {
    setEditingVendor(vendor);
    setBusinessNatures(vendor?.businessNatures ?? []);
    setCompanyType(vendor?.companyType || NONE);
    setPaymentTerms(vendor?.paymentTerms || NONE);
    setRating(vendor?.rating ? String(vendor.rating) : '0');
    setActive(vendor?.isActive ?? true);
    setIsDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    const text = (key: string) => {
      const value = String(formData.get(key) ?? '').trim();
      return value || null;
    };

    const data = {
      name: text('name'),
      registrationNo: text('registrationNo'),
      contactPerson: text('contactPerson'),
      email: text('email'),
      phone: text('phone'),
      address: text('address'),
      bankName: text('bankName'),
      bankAccountNo: text('bankAccountNo'),
      taxId: text('taxId'),
      category: text('category'),
      website: text('website'),
      notes: text('notes'),
      businessNatures,
      companyType: companyType === NONE ? null : companyType,
      paymentTerms: paymentTerms === NONE ? null : paymentTerms,
      rating: rating === '0' ? null : Number(rating),
      isActive: active,
    };

    if (editingVendor) {
      updateMutation.mutate({ id: editingVendor.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleOpenChange = (open: boolean) => {
    setIsDialogOpen(open);
    if (!open) setEditingVendor(null);
  };

  const columns: DataTableColumn<Vendor>[] = [
    {
      key: 'name',
      header: 'Name',
      accessor: (vendor) => (
        <div className="min-w-0 space-y-1">
          <span className="font-medium">{vendor.name}</span>
          <p className="truncate text-xs text-muted-foreground">
            {[vendor.contactPerson, vendor.email].filter(Boolean).join(' · ') ||
              'No contact recorded'}
          </p>
          {vendor.businessNatures && vendor.businessNatures.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {vendor.businessNatures.slice(0, 2).map((nature) => (
                <Badge
                  key={nature}
                  variant="outline"
                  className="px-1.5 py-0 text-[10px] font-normal"
                >
                  {nature}
                </Badge>
              ))}
              {vendor.businessNatures.length > 2 && (
                <span className="text-[10px] text-muted-foreground">
                  +{vendor.businessNatures.length - 2}
                </span>
              )}
            </div>
          )}
        </div>
      ),
      sortValue: (vendor) => vendor.name,
      sortable: true,
    },
    {
      key: 'phone',
      header: 'Phone',
      accessor: (vendor) => vendor.phone || '-',
    },
    {
      key: 'category',
      header: 'Category',
      accessor: (vendor) => vendor.category || '-',
    },
    {
      key: 'rating',
      header: 'Rating',
      render: (vendor) =>
        vendor.rating ? (
          <div className="flex items-center gap-1">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star key={i} className={`h-3 w-3 ${i < vendor.rating! ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`} />
            ))}
          </div>
        ) : (
          '-'
        ),
      sortValue: (vendor) => vendor.rating ?? null,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (vendor) => (
        can('procurement.vendor.manage') ? (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              title="Edit vendor"
              onClick={() => openVendorDialog(vendor)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              title="Remove vendor"
              onClick={() => deleteMutation.mutate(vendor.id)}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        ) : null
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Vendors" description="Manage your vendor/supplier registry">
        <Can permission="procurement.vendor.manage">
          <Button onClick={() => openVendorDialog(null)}>
            <Plus className="mr-2 h-4 w-4" /> Add Vendor
          </Button>
        </Can>
      </PageHeader>

      <FormDialog
        key={editingVendor?.id || 'new'}
        open={isDialogOpen}
        onOpenChange={handleOpenChange}
        title={editingVendor ? 'Edit Vendor' : 'Add Vendor'}
        description={editingVendor ? 'Update vendor details in the registry' : 'Register a new vendor or supplier'}
        maxWidth="xl"
        onSubmit={handleSubmit}
        submitLabel={editingVendor ? 'Update' : 'Create'}
        isSubmitting={createMutation.isPending || updateMutation.isPending}
      >
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Name *</Label>
            <Input name="name" defaultValue={editingVendor?.name} placeholder="e.g. Apex IT Solutions Sdn Bhd" required />
          </div>
          <div>
            <Label>Registration No</Label>
            <Input name="registrationNo" defaultValue={editingVendor?.registrationNo ?? ''} placeholder="e.g. 202301234567 (1234567-X)" />
          </div>
          <div>
            <Label>Contact Person</Label>
            <Input name="contactPerson" defaultValue={editingVendor?.contactPerson ?? ''} placeholder="e.g. Nurul Aina" />
          </div>
          <div>
            <Label>Email</Label>
            <Input name="email" type="email" defaultValue={editingVendor?.email ?? ''} placeholder="sales@vendor.com" />
          </div>
          <div>
            <Label>Phone</Label>
            <Input name="phone" defaultValue={editingVendor?.phone ?? ''} placeholder="+60 3-8000 1234" />
          </div>
          <div>
            <Label>Category</Label>
            <Input name="category" defaultValue={editingVendor?.category ?? ''} placeholder="e.g. IT Hardware" />
          </div>

          <div className="col-span-2 space-y-2">
            <Label>Business nature</Label>
            <MultiSelect
              options={BUSINESS_NATURE_OPTIONS}
              selected={businessNatures}
              onChange={setBusinessNatures}
              placeholder="Select one or more lines of business"
            />
            <p className="text-xs text-muted-foreground">
              What this company supplies. Select all that apply.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Company type</Label>
            <Select value={companyType} onValueChange={setCompanyType}>
              <SelectTrigger>
                <SelectValue placeholder="Select a legal form" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not specified</SelectItem>
                {COMPANY_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Payment terms</Label>
            <Select value={paymentTerms} onValueChange={setPaymentTerms}>
              <SelectTrigger>
                <SelectValue placeholder="Select payment terms" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not specified</SelectItem>
                {PAYMENT_TERMS.map((term) => (
                  <SelectItem key={term} value={term}>
                    {term}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label>Website</Label>
            <Input name="website" defaultValue={editingVendor?.website ?? ''} placeholder="https://vendor.com" />
          </div>
          <div>
            <Label>Tax ID</Label>
            <Input name="taxId" defaultValue={editingVendor?.taxId ?? ''} placeholder="e.g. SST W10-1808-32000123" />
          </div>
          <div>
            <Label>Bank Name</Label>
            <Input name="bankName" defaultValue={editingVendor?.bankName ?? ''} placeholder="e.g. Maybank" />
          </div>
          <div>
            <Label>Bank Account No</Label>
            <Input name="bankAccountNo" defaultValue={editingVendor?.bankAccountNo ?? ''} placeholder="e.g. 5140 1234 5678" />
          </div>

          <div className="space-y-2">
            <Label>Rating</Label>
            <Select value={rating} onValueChange={setRating}>
              <SelectTrigger>
                <SelectValue placeholder="Not rated" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Not rated</SelectItem>
                <SelectItem value="1">1 — Poor</SelectItem>
                <SelectItem value="2">2 — Fair</SelectItem>
                <SelectItem value="3">3 — Good</SelectItem>
                <SelectItem value="4">4 — Very good</SelectItem>
                <SelectItem value="5">5 — Excellent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <div className="flex w-full items-center justify-between rounded-md border px-3 py-2.5 dark:border-gray-700">
              <div>
                <p className="text-sm font-medium">Active vendor</p>
                <p className="text-xs text-muted-foreground">
                  Inactive vendors are hidden from RFQ and PO pickers.
                </p>
              </div>
              <Switch checked={active} onCheckedChange={setActive} aria-label="Active vendor" />
            </div>
          </div>

          <div className="col-span-2">
            <Label>Address</Label>
            <Textarea
              name="address"
              defaultValue={editingVendor?.address ?? ''}
              placeholder="Street, city, postcode, state"
              rows={2}
            />
          </div>
          <div className="col-span-2">
            <Label>Notes</Label>
            <Textarea
              name="notes"
              defaultValue={editingVendor?.notes ?? ''}
              placeholder="Internal notes — lead time, quality history, contacts…"
              rows={2}
            />
          </div>
        </div>
      </FormDialog>

      <DataTable
        columns={columns}
        data={vendors}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search vendors...' }}
        emptyTitle="No vendors found"
      />
    </div>
  );
}
