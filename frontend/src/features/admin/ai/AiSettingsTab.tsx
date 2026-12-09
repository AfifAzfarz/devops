import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Loader2, PlugZap, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import toast from '@/lib/toast';
import { aiSettingsApi, type AiGatewayPublicConfig } from '@/features/ai/api/ai';

/**
 * AI gateway configuration.
 *
 * The API key is write-only like the portal's Turnstile secret: GET returns
 * only a masked hint, and leaving the field empty keeps what is stored. The
 * endpoint is the already-hosted GPU VM — this platform only orchestrates it.
 * Per-user limits set here are the defaults; individual overrides live on the
 * AI Assistant → Usage page.
 */

const EMPTY: AiGatewayPublicConfig = {
  baseUrl: 'https://intelligent.map2u.com.my/v1',
  embedBaseUrl: 'http://embeddings:8090/v1',
  chatModel: 'qwen2.5:7b-instruct',
  visionModel: 'qwen2.5vl:7b',
  embedModel: 'bge-large-en-v1.5',
  embeddingDim: 1024,
  temperature: 0.3,
  defaultHourlyLimit: 30,
  defaultDailyTokenLimit: 200000,
  apiKeySet: false,
  apiKeyHint: '',
};

export function AiSettingsTab() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AiGatewayPublicConfig>(EMPTY);
  const [keyInput, setKeyInput] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [models, setModels] = useState<string[] | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['ai-settings'],
    queryFn: aiSettingsApi.get,
  });

  useEffect(() => {
    if (!data || loaded) return;
    setForm(data);
    setLoaded(true);
  }, [data, loaded]);

  const save = useMutation({
    mutationFn: () =>
      aiSettingsApi.save({
        ...form,
        apiKey: keyInput.trim() || undefined,
      }),
    onSuccess: (result) => {
      setForm(result);
      setKeyInput('');
      setModels(null);
      queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
      queryClient.invalidateQueries({ queryKey: ['ai-models'] });
      toast.success('AI settings saved');
    },
    onError: () => toast.error('Failed to save AI settings'),
  });

  const test = useMutation({
    mutationFn: aiSettingsApi.test,
    onSuccess: (result) => {
      if (result.success) {
        setModels(result.data?.models ?? []);
        toast.success(result.message ?? 'Connection successful');
      } else {
        setModels(null);
        toast.error(result.message ?? 'Connection failed');
      }
    },
    onError: (err: unknown) => {
      const ax = err as { response?: { data?: { message?: string } } };
      setModels(null);
      toast.error(ax.response?.data?.message ?? 'Connection failed');
    },
  });

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-4 w-4" />
          AI Gateway
        </CardTitle>
        <CardDescription>
          The OpenAI-compatible endpoint on your GPU server. Everything here is
          server-side — users never see the key. Open-source models only.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="ai-base-url" className="dark:text-gray-400">
              Base URL (OpenAI-compatible)
            </Label>
            <Input
              id="ai-base-url"
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              placeholder="https://intelligent.map2u.com.my/v1"
            />
            <p className="text-xs text-muted-foreground">
              Include the <code className="rounded bg-muted px-1">/v1</code> path. The gateway must serve
              <code className="mx-1 rounded bg-muted px-1">/chat/completions</code>,
              <code className="rounded bg-muted px-1">/embeddings</code> and
              <code className="ml-1 rounded bg-muted px-1">/models</code>.
            </p>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="ai-embed-url" className="dark:text-gray-400">
              Embeddings endpoint
            </Label>
            <Input
              id="ai-embed-url"
              value={form.embedBaseUrl}
              onChange={(e) => setForm({ ...form, embedBaseUrl: e.target.value })}
              placeholder="http://embeddings:8090/v1"
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Your chat gateway does not serve embeddings; this points at the self-hosted FastEmbed container.
            </p>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="ai-key" className="dark:text-gray-400">
                Gateway API key
              </Label>
              {form.apiKeySet && (
                <Badge variant="secondary" className="text-[10px] font-normal">
                  Stored {form.apiKeyHint}
                </Badge>
              )}
            </div>
            <Input
              id="ai-key"
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder={form.apiKeySet ? 'Stored — enter a new key to replace' : 'sk-gw-…'}
              autoComplete="off"
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Write-only: leave empty to keep the stored key. Never committed to the repository.
            </p>
          </div>
        </div>

        <Separator />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="ai-chat-model" className="dark:text-gray-400">
              Chat model
            </Label>
            <Input
              id="ai-chat-model"
              value={form.chatModel}
              onChange={(e) => setForm({ ...form, chatModel: e.target.value })}
              placeholder="qwen2.5:7b-instruct"
              className="font-mono text-sm"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-vision-model" className="dark:text-gray-400">
              Vision model
            </Label>
            <Input
              id="ai-vision-model"
              value={form.visionModel}
              onChange={(e) => setForm({ ...form, visionModel: e.target.value })}
              placeholder="qwen2.5vl:7b"
              className="font-mono text-sm"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-embed-model" className="dark:text-gray-400">
              Embedding model
            </Label>
            <Input
              id="ai-embed-model"
              value={form.embedModel}
              onChange={(e) => setForm({ ...form, embedModel: e.target.value })}
              placeholder="bge-large-en-v1.5"
              className="font-mono text-sm"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-embed-dim" className="dark:text-gray-400">
              Embedding dimension
            </Label>
            <Input
              id="ai-embed-dim"
              type="number"
              min={64}
              max={4096}
              value={form.embeddingDim}
              onChange={(e) => setForm({ ...form, embeddingDim: Number(e.target.value) || 1024 })}
              className="tabular-nums"
            />
            <p className="text-xs text-muted-foreground">
              Fixed by the vector column. Changing it requires re-creating the index and re-embedding.
            </p>
          </div>
        </div>

        <Separator />

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            <Label className="text-base">Default usage limits</Label>
          </div>
          <p className="text-xs text-muted-foreground">
            Applied to every user unless an override is set on AI Assistant → Usage.
          </p>
          <div className="space-y-2">
            <Label htmlFor="ai-temperature">Response temperature</Label>
            <Input
              id="ai-temperature"
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={form.temperature}
              onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) || 0 })}
            />
            <p className="text-xs text-muted-foreground">
              Lower values (0.2–0.4) make wording more stable. High values make a small
              model more likely to produce clipped or odd phrases.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ai-hourly">Messages per hour</Label>
              <Input
                id="ai-hourly"
                type="number"
                min={1}
                value={form.defaultHourlyLimit}
                onChange={(e) => setForm({ ...form, defaultHourlyLimit: Number(e.target.value) || 30 })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-daily">Tokens per day</Label>
              <Input
                id="ai-daily"
                type="number"
                min={1}
                value={form.defaultDailyTokenLimit}
                onChange={(e) => setForm({ ...form, defaultDailyTokenLimit: Number(e.target.value) || 200000 })}
              />
            </div>
          </div>
        </div>

        {models && (
          <div className="rounded-lg border border-green-300 bg-green-50 p-4 text-xs dark:border-green-800 dark:bg-green-950/20">
            <p className="mb-2 font-medium text-green-700 dark:text-green-300">
              Connected — {models.length} model{models.length === 1 ? '' : 's'} available:
            </p>
            <div className="flex flex-wrap gap-1">
              {models.map((model) => (
                <Badge key={model} variant="outline" className="font-mono text-[10px] font-normal">{model}</Badge>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t dark:border-gray-800 pt-4">
          <Button
            variant="outline"
            onClick={() => test.mutate()}
            disabled={test.isPending}
          >
            {test.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <PlugZap className="mr-2 h-4 w-4" />
            )}
            Test connection
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save AI settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
