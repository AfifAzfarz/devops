import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpenText,
  CheckCircle,
  CircleAlert,
  Clock,
  Database,
  FileCode,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { FileDropzone } from '@/components/ui/file-dropzone';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import toast from '@/lib/toast';
import { aiKbApi, type KbDocument } from '../api/ai';

/**
 * Knowledgebase — the "training" surface for RAG.
 *
 * Adding text here embeds it into `kb_chunks`; every chat then retrieves the
 * closest chunks as reference data. Nothing fine-tunes a model. Files pasted
 * or uploaded are indexed inline (the status column shows where the job got
 * to), and the chunk viewer runs the same retrieval search chat uses so an
 * editor can see what the assistant will actually find.
 */

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-muted text-muted-foreground',
  processing: 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300',
  ready: 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300',
};

function StatusBadge({ document }: { document: KbDocument }) {
  return (
    <Badge variant="outline" className={cn('border-transparent', STATUS_STYLE[document.status] ?? STATUS_STYLE.pending)}>
      {document.status === 'processing' && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
      {document.status === 'ready' && <CheckCircle className="mr-1 h-3 w-3" />}
      {document.status === 'failed' && <CircleAlert className="mr-1 h-3 w-3" />}
      {document.status === 'pending' && <Clock className="mr-1 h-3 w-3" />}
      {document.status}
      {document.status === 'ready' && document.chunkCount > 0 && ` · ${document.chunkCount} chunks`}
    </Badge>
  );
}

export function KnowledgebasePage() {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [chunksFor, setChunksFor] = useState<KbDocument | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const { data: documents = [], isLoading } = useQuery({
    queryKey: ['kb-documents'],
    queryFn: aiKbApi.documents,
    // Indexing runs inline; poll while any document is mid-flight so the
    // badges update without a manual refresh.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((d: KbDocument) => d.status === 'pending' || d.status === 'processing')
        ? 2000
        : false,
  });

  const { data: chunkData } = useQuery({
    queryKey: ['kb-chunks', chunksFor?.id],
    queryFn: () => aiKbApi.chunks(chunksFor!.id),
    enabled: Boolean(chunksFor),
  });

  const upload = useMutation({
    mutationFn: () => aiKbApi.upload(files, text, title),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-documents'] });
      setFiles([]);
      setText('');
      setTitle('');
      toast.success('Document added — indexing started');
    },
    onError: () => toast.error('Could not add the document'),
  });

  const reindex = useMutation({
    mutationFn: (id: number) => aiKbApi.reindex(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-documents'] });
      queryClient.invalidateQueries({ queryKey: ['kb-chunks'] });
      toast.success('Document reindexed');
    },
    onError: () => toast.error('Reindex failed'),
  });

  const setActive = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) => aiKbApi.setActive(id, isActive),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['kb-documents'] }),
    onError: () => toast.error('Could not change the document'),
  });

  const remove = useMutation({
    mutationFn: (id: number) => aiKbApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-documents'] });
      if (chunksFor?.id === remove.variables) setChunksFor(null);
      toast.success('Document removed');
    },
    onError: () => toast.error('Could not remove the document'),
  });

  const search = useMutation({
    // The query is an argument so the example chips can run a search without
    // waiting for React state to settle.
    mutationFn: (query: string) => aiKbApi.search(query),
    onError: () => toast.error('Search failed'),
  });

  return (
    <div className="animate-fade-in space-y-4">
      <PageHeader
        title="Knowledgebase"
        description="Documents and notes the assistant retrieves when answering. Adding content here is the RAG equivalent of training — no model weights are changed."
        icon={BookOpenText}
      >
        <Badge variant="secondary" className="text-xs font-normal">
          {documents.filter((d) => d.status === 'ready').length} indexed · {documents.length} total
        </Badge>
      </PageHeader>

      {/* Add content */}
      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="space-y-2">
            <Label htmlFor="kb-title">Title (optional)</Label>
            <Input
              id="kb-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. IT support procedures"
            />
          </div>

          <div className="space-y-2">
            <Label>Files</Label>
            <FileDropzone
              accept=".pdf,.txt,.md,.csv,.json,.doc,.docx,.js,.ts,.py,.sql,.sh,.yml,.yaml,.html"
              maxFiles={5}
              sizeHint={`PDF, Word or text/code · 20MB each · max 5 files${files.length ? ` · ${files.length} selected` : ''}`}
              onFiles={setFiles}
              disabled={upload.isPending}
            />
            {files.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {files.map((file) => (
                  <span
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    className="inline-flex items-center gap-1.5 rounded bg-muted px-2 py-1 text-xs"
                  >
                    <span className="max-w-[180px] truncate">{file.name}</span>
                    <button
                      type="button"
                      title={`Remove ${file.name}`}
                      onClick={() => setFiles((prev) => prev.filter((f) => f !== file))}
                      className="text-muted-foreground hover:text-red-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="kb-text">Or paste text</Label>
            <Textarea
              id="kb-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
              placeholder="Paste a procedure, FAQ, policy note or code snippet to make it searchable…"
              className="font-mono text-xs"
            />
          </div>

          <div className="flex justify-end">
            <Button
              onClick={() => upload.mutate()}
              disabled={upload.isPending || (files.length === 0 && !text.trim())}
            >
              {upload.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Database className="mr-2 h-4 w-4" />
              )}
              Add to Knowledgebase
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Search the same index chat uses */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-4 w-4 text-primary" />
            Test retrieval
          </CardTitle>
          <CardDescription className="text-xs">
            Ask a question the way a user would. This runs the same semantic
            search the assistant performs before it answers — no model call,
            no tokens spent.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="kb-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    e.preventDefault();
                    search.mutate(searchQuery.trim());
                  }
                }}
                placeholder="Ask something the documents should answer…"
                className="h-10 pl-9 pr-16"
                disabled={search.isPending}
              />
              <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-border/60 bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                ↵
              </kbd>
            </div>
            <Button
              className="h-10 sm:w-32"
              disabled={!searchQuery.trim() || search.isPending}
              onClick={() => search.mutate(searchQuery.trim())}
            >
              {search.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Search className="mr-2 h-4 w-4" />
              )}
              Search
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Try:</span>
            {[
              'Where do I find my payslip?',
              'How do I request annual leave?',
              'What is the office wifi password?',
            ].map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => {
                  setSearchQuery(example);
                  search.mutate(example);
                }}
                className="rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 transition-colors hover:border-primary/50 hover:text-primary"
                title={`Search for “${example}”`}
              >
                {example}
              </button>
            ))}
            <span className="ml-auto tabular-nums">
              {documents.filter((d) => d.status === 'ready' && d.isActive).length} documents indexed
            </span>
          </div>

          {search.isError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Search failed. Check that the embeddings service is running.</span>
            </div>
          )}

          {/* Results live inside the panel so the page does not jump between
              the query and its answer. */}
          {search.data && (
            <div className="space-y-2 border-t border-border/50 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">
                  {search.data.length} matching chunk{search.data.length === 1 ? '' : 's'}
                </span>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Closest first
                </span>
              </div>

              {search.data.length === 0 ? (
                <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-border/60 py-8 text-center">
                  <Search className="h-5 w-5 text-muted-foreground" />
                  <p className="text-sm font-medium">No matching content</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Nothing in the indexed documents is close enough to this question. Try
                    different words, or add a document that covers it.
                  </p>
                </div>
              ) : (
                search.data.map((chunk, index) => (
                  <div
                    key={`${chunk.chunkIndex}-${index}`}
                    className="rounded-lg border border-border/60 bg-muted/20 p-3"
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {chunk.documentTitle}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        chunk #{chunk.chunkIndex + 1}
                      </span>
                      <div className="ml-auto flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${Math.min(100, Math.max(0, chunk.score * 100))}%` }}
                          />
                        </div>
                        <span className="w-10 text-right text-[11px] font-medium tabular-nums text-muted-foreground">
                          {(chunk.score * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                      {chunk.content.slice(0, 600)}
                      {chunk.content.length > 600 && '…'}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Documents */}
      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Document</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Added by</TableHead>
              <TableHead className="text-right pr-4">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={5} className="p-6 text-center text-sm text-muted-foreground">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : documents.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="p-10 text-center text-sm text-muted-foreground">
                  Nothing in the Knowledgebase yet. Add a file or paste a note above.
                </TableCell>
              </TableRow>
            ) : (
              documents.map((document) => (
                <TableRow key={document.id} className={cn(!document.isActive && 'opacity-50')}>
                  <TableCell className="pl-4">
                    <div className="flex items-center gap-2">
                      {document.mimeType?.includes('code') || /\.(js|ts|py|sql)$/.test(document.title) ? (
                        <FileCode className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <FileText className="h-4 w-4 text-muted-foreground" />
                      )}
                      <div className="min-w-0">
                        <span className="block max-w-[280px] truncate text-sm font-medium">{document.title}</span>
                        {document.status === 'failed' && document.errorMessage && (
                          <span className="block max-w-[280px] truncate text-xs text-red-600" title={document.errorMessage}>
                            {document.errorMessage}
                          </span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell><StatusBadge document={document} /></TableCell>
                  <TableCell className="text-xs text-muted-foreground">{document.sourceType}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {document.uploadedByUser?.name ?? '—'}
                  </TableCell>
                  <TableCell className="text-right pr-4">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        title="View chunks"
                        onClick={() => setChunksFor(document)}
                      >
                        <BookOpenText className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Reindex"
                        disabled={reindex.isPending}
                        onClick={() => reindex.mutate(document.id)}
                      >
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        title={document.isActive ? 'Exclude from answers' : 'Include in answers'}
                        onClick={() => setActive.mutate({ id: document.id, isActive: !document.isActive })}
                      >
                        {document.isActive ? <CheckCircle className="h-4 w-4 text-green-600" /> : <X className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Remove document"
                        onClick={() => {
                          if (window.confirm(`Remove "${document.title}" from the Knowledgebase?`)) {
                            remove.mutate(document.id);
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-red-600" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Chunk viewer */}
      <Dialog open={Boolean(chunksFor)} onOpenChange={(open) => !open && setChunksFor(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{chunksFor?.title} — chunks</DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {!chunkData ? (
              <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
            ) : chunkData.chunks.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No chunks indexed yet.</p>
            ) : (
              chunkData.chunks.map((chunk) => (
                <div key={chunk.id} className="rounded border border-border/50 bg-muted/20 p-3 text-xs">
                  <div className="mb-1 flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">#{chunk.chunk_index + 1}</Badge>
                    <span className="text-muted-foreground">~{chunk.token_estimate} tokens</span>
                    {chunk.has_embedding && (
                      <Badge variant="secondary" className="text-[10px] font-normal">embedded</Badge>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-muted-foreground">{chunk.content}</p>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
