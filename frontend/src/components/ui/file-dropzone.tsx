import { useCallback, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Drag-and-drop file picker.
 *
 * Instead of a bare "Choose files" button, this gives one surface that accepts
 * both a drop and a click. The drop handlers live here so every form gets the
 * same behaviour (drag depth tracking stops the highlight flickering when the
 * cursor crosses a child element) instead of copying them page by page.
 *
 * The component owns only the interaction. The parent owns the File[] state
 * and decides which types and sizes are acceptable.
 */
export interface FileDropzoneProps {
  /** Called with the files dropped or picked. Already capped at `maxFiles`. */
  onFiles: (files: File[]) => void;
  /** HTML accept attribute, e.g. ".pdf,.png,.txt". */
  accept?: string;
  maxFiles?: number;
  /** Shown in the hint line, e.g. "15MB each". */
  sizeHint?: string;
  /** Main prompt, defaults to "Drop files here or click to browse". */
  label?: string;
  disabled?: boolean;
  className?: string;
}

export function FileDropzone({
  onFiles,
  accept,
  maxFiles = 5,
  sizeHint,
  label = 'Drop files here or click to browse',
  disabled = false,
  className,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragEnter = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    // dragenter fires for children too; a depth counter keeps the border
    // highlighted until the cursor really leaves the dropzone.
    dragDepth.current += 1;
    setIsDragOver(true);
  }, [disabled]);

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) event.dataTransfer.dropEffect = 'copy';
  }, [disabled]);

  const handleDragLeave = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setIsDragOver(false);
    if (disabled) return;

    const files = Array.from(event.dataTransfer.files ?? []).slice(0, maxFiles);
    if (files.length > 0) onFiles(files);
  }, [disabled, maxFiles, onFiles]);

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !disabled) {
          event.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors',
        isDragOver
          ? 'border-primary bg-primary/5'
          : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50',
        disabled && 'pointer-events-none opacity-50',
        className
      )}
    >
      <UploadCloud className={cn('h-6 w-6', isDragOver ? 'text-primary' : 'text-muted-foreground')} />
      <span className="text-sm font-medium">{label}</span>
      {sizeHint && <span className="text-xs text-muted-foreground">{sizeHint}</span>}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={accept}
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []).slice(0, maxFiles);
          if (files.length > 0) onFiles(files);
          // Reset so picking the same file twice still fires onChange.
          event.target.value = '';
        }}
      />
    </div>
  );
}
