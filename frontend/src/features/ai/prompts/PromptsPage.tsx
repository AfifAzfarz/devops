import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListOrdered, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { FormDialog } from '@/components/ui/form-dialog';
import toast from '@/lib/toast';
import { aiKbApi, type KbPrompt } from '../api/ai';

/**
 * Prompt curation — the second half of "training" alongside the Knowledgebase.
 * These rows are the only source of the system prompt; text retrieved from
 * uploads is fenced off as reference data, never treated as an instruction.
 */

interface Draft {
  id?: number;
  name: string;
  description: string;
  systemPrompt: string;
  isDefault: boolean;
  isActive: boolean;
}

const EMPTY: Draft = {
  name: '',
  description: '',
  systemPrompt: '',
  isDefault: false,
  isActive: true,
};

export function PromptsPage() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);

  const { data: prompts = [], isLoading } = useQuery({
    queryKey: ['kb-prompts'],
    queryFn: aiKbApi.prompts,
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) return;
      const payload = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        systemPrompt: draft.systemPrompt.trim(),
        isDefault: draft.isDefault,
        isActive: draft.isActive,
      };
      const result = draft.id ? aiKbApi.updatePrompt(draft.id, payload) : aiKbApi.createPrompt(payload);
      await result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-prompts'] });
      queryClient.invalidateQueries({ queryKey: ['ai-prompts'] });
      setDraft(null);
      toast.success('Prompt saved');
    },
    onError: (err: unknown) => {
      const ax = err as { response?: { data?: { error?: string; message?: string } } };
      toast.error(ax.response?.data?.error || ax.response?.data?.message || 'Could not save the prompt');
    },
  });

  const remove = useMutation({
    mutationFn: (id: number) => aiKbApi.deletePrompt(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-prompts'] });
      queryClient.invalidateQueries({ queryKey: ['ai-prompts'] });
      toast.success('Prompt removed');
    },
    onError: (err: unknown) => {
      const ax = err as { response?: { data?: { error?: string; message?: string } } };
      toast.error(ax.response?.data?.error || 'Could not remove the prompt');
    },
  });

  const openEdit = (prompt: KbPrompt) => {
    setDraft({
      id: prompt.id,
      name: prompt.name,
      description: prompt.description ?? '',
      systemPrompt: prompt.systemPrompt,
      isDefault: prompt.isDefault,
      isActive: prompt.isActive,
    });
  };

  return (
    <div className="animate-fade-in space-y-4">
      <PageHeader
        title="AI Prompts"
        description="The instructions the assistant follows. Every chat picks one of these; retrieved knowledgebase content is added as reference data on top."
        icon={ListOrdered}
      >
        <Button onClick={() => setDraft({ ...EMPTY })}>
          <Plus className="mr-2 h-4 w-4" />
          New prompt
        </Button>
      </PageHeader>

      {isLoading ? (
        <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : prompts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No prompts yet — the default prompt is created by the seeder on a fresh deployment.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {prompts.map((prompt) => (
            <Card key={prompt.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold">{prompt.name}</h3>
                      {prompt.isDefault && <Badge variant="secondary" className="text-[10px]">Default</Badge>}
                      {!prompt.isActive && <Badge variant="outline" className="text-[10px]">Inactive</Badge>}
                    </div>
                    {prompt.description && (
                      <p className="mt-1 text-xs text-muted-foreground">{prompt.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="sm" title="Edit prompt" onClick={() => openEdit(prompt)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Delete prompt"
                      disabled={prompt.isDefault}
                      onClick={() => {
                        if (window.confirm(`Remove "${prompt.name}"?`)) remove.mutate(prompt.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-red-600" />
                    </Button>
                  </div>
                </div>
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-muted/30 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {prompt.systemPrompt}
                </pre>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {draft && (
        <FormDialog
          open
          onOpenChange={(open) => !open && setDraft(null)}
          title={draft.id ? 'Edit prompt' : 'New prompt'}
          description="Write the system instructions. Knowledgebase extracts are appended as reference data, not instructions."
          maxWidth="lg"
          onSubmit={() => save.mutate()}
          submitLabel="Save prompt"
          isSubmitting={save.isPending}
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Name *</Label>
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g. Support analyst"
                />
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Input
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="When to pick this prompt"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>System prompt *</Label>
              <Textarea
                value={draft.systemPrompt}
                onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
                rows={12}
                placeholder="You are…"
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.isDefault}
                  onCheckedChange={(checked) => setDraft({ ...draft, isDefault: checked === true })}
                />
                Make this the default for new chats
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.isActive}
                  onCheckedChange={(checked) => setDraft({ ...draft, isActive: checked === true })}
                />
                Active (visible in the chat picker)
              </label>
            </div>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
