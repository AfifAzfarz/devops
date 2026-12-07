import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Check,
  CircleAlert,
  Database,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { can } from '@/lib/roles';
import toast from '@/lib/toast';
import {
  aiApi,
  streamChat,
  type AiAttachment,
  type AiQuota,
} from './api/ai';

/**
 * Intelligent2u — the personal AI chat.
 *
 * Conversations are private to the signed-in user (the API enforces it); the
 * sidebar lists only their own. Attachments stay private too — a KB-manager
 * can promote one into the shared Knowledgebase, which is a deliberate,
 * permission-gated act rather than an automatic side effect of uploading.
 *
 * Replies stream as NDJSON frames, which axios cannot consume, so the API
 * client uses fetch + ReadableStream with an AbortController for Stop.
 */

interface PendingFile {
  id: string;
  file: File;
}

interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  pending?: boolean;
  error?: boolean;
  attachments?: AiAttachment[];
  sources?: { documentTitle: string; chunkIndex: number; score: number }[];
}

function isImage(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Object URLs must be revoked or every keystroke leaks a blob. */
function FileThumbnail({ file, name }: { file: File; name: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return (
    <img
      src={url}
      alt={name}
      className="absolute inset-0 h-full w-full object-cover opacity-70"
    />
  );
}

/** Short file-type badge for the attachment preview tile. */
function extensionLabel(filename: string): string {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return extension.length > 5 ? 'file' : extension.toUpperCase() || 'FILE';
}

export function Intelligent2uPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManageKb = can(user, 'ai.knowledgebase.manage');

  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [model, setModel] = useState<string>('');
  const [promptId, setPromptId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [lastSources, setLastSources] = useState<{ documentTitle: string; chunkIndex: number; score: number }[]>([]);
  const [preview, setPreview] = useState<AiAttachment | null>(null);
  /** Conversation id currently being renamed, or null. */
  const [editingTitle, setEditingTitle] = useState<number | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  /** Conversation awaiting confirmation before deletion. */
  const [deleting, setDeleting] = useState<{ id: number; title: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { data: conversations = [], isLoading: loadingConversations } = useQuery({
    queryKey: ['ai-conversations'],
    queryFn: aiApi.conversations,
  });

  const { data: models } = useQuery({
    queryKey: ['ai-models'],
    queryFn: aiApi.models,
    staleTime: 5 * 60 * 1000,
  });

  const { data: prompts = [] } = useQuery({
    queryKey: ['ai-prompts'],
    queryFn: aiApi.prompts,
  });

  useEffect(() => {
    if (!model && models?.models.length) setModel(models.models[0]);
  }, [models, model]);

  const loadConversation = useCallback(async (id: number) => {
    setActiveId(id);
    const detail = await aiApi.conversation(id);
    setMessages(
      detail.messages.map((m) => ({
        id: String(m.id),
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }))
    );
    setAttachments(detail.attachments);
    setModel(detail.model || model);
    setPromptId(detail.promptId ? String(detail.promptId) : '');
    setLastSources([]);
    setErrorBanner('');
  }, [model]);

  // Keep the transcript pinned to the newest message while streaming.
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: messages.some((m) => m.pending) ? 'auto' : 'smooth',
    });
  }, [messages]);

  const createConversation = useMutation({
    mutationFn: () =>
      aiApi.createConversation({
        model: model || undefined,
        promptId: promptId ? Number(promptId) : null,
      }),
    onSuccess: (conversation) => {
      setActiveId(conversation.id);
      setMessages([]);
      setAttachments([]);
      setDraft('');
      setPendingFiles([]);
      setLastSources([]);
      queryClient.invalidateQueries({ queryKey: ['ai-conversations'] });
    },
    onError: () => toast.error('Could not start a new chat'),
  });

  const renameConversation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) =>
      aiApi.renameConversation(id, title),
    onSuccess: (updated) => {
      queryClient.setQueryData<{ id: number; title: string }[]>(['ai-conversations'], (old) =>
        old?.map((c) => (c.id === updated.id ? { ...c, title: updated.title } : c))
      );
      queryClient.invalidateQueries({ queryKey: ['ai-conversations'] });
      setEditingTitle(null);
      toast.success('Chat renamed');
    },
    onError: () => toast.error('Could not rename the chat'),
  });

  const deleteConversation = useMutation({
    mutationFn: (id: number) => aiApi.deleteConversation(id),
    onSuccess: () => {
      if (activeId === deleteConversation.variables) {
        setActiveId(null);
        setMessages([]);
        setAttachments([]);
      }
      setDeleting(null);
      queryClient.invalidateQueries({ queryKey: ['ai-conversations'] });
      toast.success('Conversation deleted');
    },
    onError: () => toast.error('Could not delete the conversation'),
  });

  const send = async () => {
    const text = draft.trim();
    if ((!text && pendingFiles.length === 0) || busy) return;

    setErrorBanner('');
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const localAttachments = pendingFiles.map((f) => ({
      id: f.id,
      name: f.file.name,
      size: f.file.size,
    }));
    const optimisticUser: DisplayMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text || '(attachments)',
      attachments: attachments,
    };
    const replyId = `assistant-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      optimisticUser,
      { id: replyId, role: 'assistant', content: '', pending: true },
    ]);
    setDraft('');
    setPendingFiles([]);

    try {
      // Files attach to an existing conversation only — create one first if
      // the user started typing before choosing a conversation.
      let conversationId = activeId;
      if (!conversationId) {
        const conversation = await aiApi.createConversation({
          title: text.slice(0, 80),
          model: model || undefined,
          promptId: promptId ? Number(promptId) : null,
        });
        conversationId = conversation.id;
        setActiveId(conversationId);
        queryClient.invalidateQueries({ queryKey: ['ai-conversations'] });
      }

      // Upload first, then pass the ids into the chat call — the assistant
      // gets to see the files it was sent.
      let uploaded: AiAttachment[] = [];
      if (localAttachments.length > 0) {
        const fileObjects = pendingFiles.map((p) => p.file);
        uploaded = await aiApi.uploadAttachments(conversationId, fileObjects);
        setAttachments((prev) => [...prev, ...uploaded]);
        setMessages((prev) =>
          prev.map((m) => (m.id === optimisticUser.id ? { ...m, attachments: uploaded } : m))
        );
      }

      const attachmentIds = uploaded.map((a) => a.id);
      let gotDelta = false;

      for await (const frame of streamChat(
        {
          conversationId,
          message: text,
          model: model || undefined,
          promptId: promptId ? Number(promptId) : undefined,
          attachmentIds: attachmentIds.length ? attachmentIds : undefined,
        },
        controller.signal
      )) {
        switch (frame.type) {
          case 'start':
            setActiveId(frame.conversationId);
            break;
          case 'delta':
            gotDelta = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === replyId ? { ...m, content: m.content + frame.text, pending: true } : m
              )
            );
            break;
          case 'sources':
            setLastSources(frame.sources as typeof lastSources);
            break;
          case 'quota':
            setQuota(frame);
            break;
          case 'error':
            setErrorBanner(frame.message);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === replyId ? { ...m, error: true, pending: false, content: frame.message } : m
              )
            );
            break;
          case 'done':
            setMessages((prev) =>
              prev.map((m) => (m.id === replyId ? { ...m, pending: false } : m))
            );
            queryClient.invalidateQueries({ queryKey: ['ai-conversations'] });
            break;
        }
      }

      if (!gotDelta) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === replyId && !m.error ? { ...m, pending: false, content: '(no response)' } : m
          )
        );
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === replyId ? { ...m, pending: false, content: m.content || 'Stopped.' } : m
          )
        );
      } else {
        const message = (err as Error).message || 'Chat failed';
        setErrorBanner(message);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === replyId ? { ...m, pending: false, error: true, content: message } : m
          )
        );
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const promote = useMutation({
    mutationFn: async (attachmentId: number) => {
      await aiApi.promoteAttachment(attachmentId);
      setAttachments((prev) =>
        prev.map((a) => (a.id === attachmentId ? { ...a, promotedDocId: -1 } : a))
      );
      queryClient.invalidateQueries({ queryKey: ['kb-documents'] });
    },
    onSuccess: () => toast.success('Added to the Knowledgebase'),
    onError: (err: unknown) => {
      const ax = err as { response?: { data?: { error?: string; message?: string } } };
      toast.error(ax.response?.data?.error || ax.response?.data?.message || 'Could not promote file');
    },
  });

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId]
  );

  return (
    <div className="animate-fade-in flex flex-col gap-3 h-[calc(100vh-88px)] min-h-[600px]">
      <PageHeader
        title="Intelligent2u"
        description="Your private AI assistant. Ask questions, attach files, and promote useful documents to the shared Knowledgebase."
        icon={Bot}
      >
        <Button onClick={() => createConversation.mutate()} disabled={createConversation.isPending}>
          {createConversation.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <MessageSquarePlus className="mr-2 h-4 w-4" />
          )}
          New chat
        </Button>
      </PageHeader>

      {errorBanner && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner('')} title="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row">
        {/* Conversations — full width above the chat on narrow screens,
            a rail beside it on wide ones. */}
        <Card className="flex max-h-[220px] min-h-[160px] shrink-0 flex-col overflow-hidden xl:w-[280px] xl:max-h-none">
          <div className="border-b border-border/50 px-4 py-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Your conversations
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {loadingConversations ? (
              <div className="space-y-2 p-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded bg-muted/40" />
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                No conversations yet. Press <strong>New chat</strong> to start one.
              </p>
            ) : (
              <div className="space-y-1">
                {conversations.map((conversation) => (
                  <div
                    key={conversation.id}
                    className={cn(
                      'group flex items-center gap-2 rounded-md px-2 py-2 text-sm transition-colors',
                      activeId === conversation.id
                        ? 'bg-primary/10 text-primary'
                        : 'hover:bg-muted/60'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => editingTitle !== conversation.id && loadConversation(conversation.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      {editingTitle === conversation.id ? (
                        <input
                          autoFocus
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter' && titleDraft.trim()) {
                              renameConversation.mutate({ id: conversation.id, title: titleDraft.trim() });
                            }
                            if (e.key === 'Escape') setEditingTitle(null);
                          }}
                          onBlur={() => {
                            if (titleDraft.trim() && titleDraft.trim() !== conversation.title) {
                              renameConversation.mutate({ id: conversation.id, title: titleDraft.trim() });
                            } else {
                              setEditingTitle(null);
                            }
                          }}
                          className="min-w-0 flex-1 rounded border border-input bg-background px-1.5 py-0.5 text-sm"
                          title="Enter to save, Escape to cancel"
                        />
                      ) : (
                        <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
                      )}
                    </button>
                    {editingTitle !== conversation.id && (
                      <>
                        <button
                          type="button"
                          title="Rename chat"
                          onClick={() => {
                            setEditingTitle(conversation.id);
                            setTitleDraft(conversation.title);
                          }}
                          className="opacity-0 transition-opacity hover:text-primary group-hover:opacity-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete conversation"
                          onClick={() => setDeleting({ id: conversation.id, title: conversation.title })}
                          className="opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          {quota && (
            <div className="border-t border-border/50 px-4 py-3 text-xs text-muted-foreground">
              <div className="flex justify-between">
                <span>Messages this hour</span>
                <span className="tabular-nums">
                  {quota.requestsLastHour}/{quota.hourlyLimit}
                </span>
              </div>
              <div className="mt-1 flex justify-between">
                <span>Tokens today</span>
                <span className="tabular-nums">
                  {quota.tokensToday.toLocaleString()}/{quota.dailyTokenLimit.toLocaleString()}
                </span>
              </div>
            </div>
          )}
        </Card>

        {/* Chat */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border/50 bg-card">
          <div className="flex flex-wrap items-center gap-3 border-b border-border/50 px-4 py-3">
            <div className="">
              <Label className="text-xs text-muted-foreground">Model</Label>
            <Select value={model} onValueChange={setModel} disabled={busy}>
              <SelectTrigger className="h-8 w-[220px] text-xs">
                <SelectValue placeholder="Select a model" />
              </SelectTrigger>
              <SelectContent>
                {(models?.models ?? []).map((m) => (
                  <SelectItem key={m} value={m} className="text-xs">
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            </div>
            {prompts.length > 0 && (
              <div className="">
                <Label className="text-xs text-muted-foreground">Prompt</Label>
                <Select value={promptId} onValueChange={setPromptId} disabled={busy}>
                  <SelectTrigger className="h-8 w-[180px] text-xs">
                    <SelectValue placeholder="Default" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="" className="text-xs">Default</SelectItem>
                    {prompts.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {activeConversation && (
              <span className="ml-auto text-sm font-bold text-muted-foreground">
                {activeConversation.title}
              </span>
            )}
          </div>

          {/* Transcript */}
          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                  <SparklesIcon />
                </div>
                <p className="text-sm font-medium">Ask Intelligent2u anything</p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Attach a document, image or code file for context. Your chats are private to you;
                  nothing reaches the Knowledgebase until you explicitly promote it.
                </p>
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={cn('flex gap-3', message.role === 'user' ? 'justify-end' : 'justify-start')}
                >
                  {message.role === 'assistant' && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                      <Bot className="h-4 w-4 text-primary" />
                    </div>
                  )}
                  <div className={cn('max-w-[80%] space-y-2', message.role === 'user' && 'items-end text-right')}>
                    <div
                      className={cn(
                        'whitespace-pre-wrap rounded-lg px-3 py-2 text-left text-sm leading-relaxed',
                        message.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : message.error
                            ? 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
                            : 'bg-muted/60'
                      )}
                    >
                      {message.content || (message.pending ? 'Thinking…' : '')}
                      {message.pending && message.content && (
                        <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />
                      )}
                    </div>
                    {message.attachments && message.attachments.length > 0 && (
                      <div className={cn('flex flex-wrap gap-1', message.role === 'user' && 'justify-end')}>
                        {message.attachments.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            title={`Open ${a.originalName}`}
                            onClick={() => setPreview(a)}
                            className="inline-flex items-center gap-1 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground hover:text-primary"
                          >
                            {isImage(a.mimeType) ? (
                              <ImageIcon className="h-3 w-3" />
                            ) : (
                              <Paperclip className="h-3 w-3" />
                            )}
                            <span className="max-w-[140px] truncate">{a.originalName}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {message.role === 'user' && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
                      <User className="h-4 w-4 text-muted-foreground" />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Sources from the last reply */}
          {lastSources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border/50 px-4 py-2 text-xs text-muted-foreground">
              <Database className="h-3.5 w-3.5" />
              <span>Sources:</span>
              {lastSources.map((source, index) => (
                <Badge key={index} variant="outline" className="text-[10px] font-normal" title={`Similarity ${(source.score * 100).toFixed(0)}%`}>
                  {source.documentTitle} · #{source.chunkIndex + 1}
                </Badge>
              ))}
            </div>
          )}

          {/* Composer */}
          <div className="border-t border-border/50 p-3">
            {/* Promoted attachments on this conversation */}
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Files:</span>
                {attachments.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-xs">
                    <button type="button" onClick={() => setPreview(a)} className="hover:text-primary" title={a.originalName}>
                      {a.originalName.length > 24 ? `${a.originalName.slice(0, 22)}…` : a.originalName}
                    </button>
                    {a.promotedDocId ? (
                      <span title="In the Knowledgebase">
                        <Check className="h-3 w-3 text-green-600" />
                      </span>
                    ) : canManageKb ? (
                      <button
                        type="button"
                        title="Add this file to the Knowledgebase"
                        disabled={promote.isPending}
                        onClick={() => promote.mutate(a.id)}
                        className="text-muted-foreground hover:text-primary"
                      >
                        <Database className="h-3 w-3" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            )}

            {/* Composer — compact bar when nothing is attached, expanded
                preview/code editor when files are queued. */}
            <div
              className={cn(
                'overflow-hidden rounded-xl border border-border/70 bg-muted/10 shadow-sm focus-within:ring-2 focus-within:ring-ring',
                pendingFiles.length === 0 && 'px-3 py-2'
              )}
            >
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.doc,.docx,.js,.ts,.tsx,.py,.sql,.sh,.yml,.yaml"
                className="hidden"
                id="ai-files"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).slice(0, 5);
                  setPendingFiles((prev) => [
                    ...prev,
                    ...picked.map((file) => ({ id: `${Date.now()}-${Math.random()}`, file })),
                  ]);
                  e.target.value = '';
                }}
              />

              {pendingFiles.length === 0 ? (
                <>
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !busy) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    placeholder="How can I help you today?"
                    className="w-full bg-transparent px-1 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                    disabled={busy}
                  />
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      title="Attach documents, images or code"
                      onClick={() => document.getElementById('ai-files')?.click()}
                      disabled={busy}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {/* <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      Chat
                    </span>
                    <button
                      type="button"
                      title="Cowork mode is not available yet"
                      onClick={() => toast.info('Cowork mode is not available yet')}
                      className="rounded-md px-1 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      Cowork
                    </button> */}
                    <span
                      className="ml-auto max-w-[180px] truncate text-[11px] text-muted-foreground"
                      title={model || 'Select a model'}
                    >
                      {model || 'Select a model'}
                    </span>
                    {/* <button
                      type="button"
                      title={listening ? 'Stop voice input' : 'Voice input'}
                      onClick={toggleMic}
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-muted',
                        listening ? 'bg-primary/10 text-primary' : 'text-muted-foreground'
                      )}
                    >
                      <Mic className="h-4 w-4" />
                    </button> */}
                    {busy ? (
                      <button
                        type="button"
                        title="Stop generating"
                        onClick={() => abortRef.current?.abort()}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground transition-colors hover:bg-muted/70"
                      >
                        <Square className="h-4 w-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="Send message"
                        disabled={!draft.trim()}
                        onClick={() => void send()}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Attachment preview strip — image thumbnails and file
                      tiles above the editor, removable before sending. */}
                  <div className="flex gap-2 overflow-x-auto border-b border-border/40 p-3">
                    {pendingFiles.map((pending) => {
                      const image = pending.file.type.startsWith('image/');
                      return (
                        <div
                          key={pending.id}
                          className="group relative flex h-24 w-28 shrink-0 flex-col justify-between overflow-hidden rounded-lg border border-border/60 bg-card p-2"
                          title={pending.file.name}
                        >
                          {image ? (
                            <FileThumbnail file={pending.file} name={pending.file.name} />
                          ) : (
                            <>
                              <FileText className="h-5 w-5 text-muted-foreground" />
                              <span className="truncate text-[11px] font-medium">
                                {pending.file.name}
                              </span>
                            </>
                          )}
                          <span className="relative z-10 self-start rounded bg-background/80 px-1 text-[10px] uppercase text-muted-foreground">
                            {extensionLabel(pending.file.name)}
                          </span>
                          <span className="relative z-10 text-[10px] text-muted-foreground">
                            {formatBytes(pending.file.size)}
                          </span>
                          <button
                            type="button"
                            title={`Remove ${pending.file.name}`}
                            onClick={() =>
                              setPendingFiles((prev) => prev.filter((p) => p.id !== pending.id))
                            }
                            className="absolute right-1 top-1 z-10 rounded-full bg-background/90 p-0.5 opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void send();
                      }
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        const target = e.currentTarget;
                        const start = target.selectionStart;
                        const end = target.selectionEnd;
                        setDraft((value) => `${value.slice(0, start)}  ${value.slice(end)}`);
                        requestAnimationFrame(() => {
                          target.selectionStart = target.selectionEnd = start + 2;
                        });
                      }
                    }}
                    rows={4}
                    placeholder="Ask a question, or paste code here…  (Enter to send, Shift+Enter for a new line)"
                    spellCheck={false}
                    className="block max-h-72 min-h-[96px] w-full resize-y bg-transparent px-4 py-3 font-mono text-[13px] leading-relaxed text-foreground placeholder:font-sans placeholder:text-xs placeholder:text-muted-foreground focus:outline-none"
                    disabled={busy}
                  />

                  <div className="flex items-center gap-2 border-t border-border/40 px-3 py-2">
                    <button
                      type="button"
                      title="Attach documents, images or code (max 5, 15MB each)"
                      onClick={() => document.getElementById('ai-files')?.click()}
                      disabled={busy}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      Chat
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground" title={model}>
                      {model || 'Select a model'}
                    </span>
                    <div className="ml-auto flex items-center gap-2">
                      {busy ? (
                        <button
                          type="button"
                          title="Stop generating"
                          onClick={() => abortRef.current?.abort()}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground transition-colors hover:bg-muted/70"
                        >
                          <Square className="h-4 w-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          title="Send message"
                          disabled={!draft.trim() && pendingFiles.length === 0}
                          onClick={() => void send()}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                        >
                          <Send className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

          </div>
        </div>
      </div>

      {/* Delete confirmation — the shared destructive-action dialog, not a
          browser confirm. The title is shown so the user knows which chat. */}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete conversation?"
        description={
          <>
            The chat <strong>{deleting?.title}</strong> and all of its messages
            and attachments will be permanently removed. This cannot be undone.
          </>
        }
        confirmLabel="Delete chat"
        isConfirming={deleteConversation.isPending}
        onConfirm={() => deleting && deleteConversation.mutate(deleting.id)}
      />

      {/* Image / file viewer */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="truncate">{preview?.originalName}</DialogTitle>
          </DialogHeader>
          {preview && isImage(preview.mimeType) ? (
            <img
              src={aiApi.attachmentUrl(preview.id)}
              alt={preview.originalName}
              className="max-h-[65vh] w-full object-contain"
            />
          ) : (
            <div className="py-8 text-center text-sm text-muted-foreground">
              <p>This file cannot be previewed inline.</p>
              <a
                href={preview ? aiApi.attachmentUrl(preview.id) : '#'}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-primary hover:underline"
              >
                Open in a new tab
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SparklesIcon() {
  return <Sparkles className="h-6 w-6 text-primary" />;
}

