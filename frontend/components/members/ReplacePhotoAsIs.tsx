'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ImageUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/get-error-message';
import {
  AS_IS_PHOTO_ACCEPT,
  membersService,
  validateAsIsPhotoFile,
  type AsIsPhotoUploadResult,
} from '@/services/members.service';

export const REPLACE_PHOTO_AS_IS_LABEL = 'Replace photo as-is (already edited)';

type Props = {
  member: {
    id: string;
    communityId: string;
    firstName: string;
    lastName: string;
    nickname?: string | null;
  };
  /** Disable while another photo save is running. */
  disabled?: boolean;
  onReplaced: (result: AsIsPhotoUploadResult) => void;
};

type Picked = { file: File; previewUrl: string; width?: number; height?: number };

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Staff-only: replace the member's ID photo with an already-edited file exactly as it is.
 * Skips the cropper and brightness/contrast entirely. Shows the file at its real aspect and
 * asks for an explicit Confirm before uploading. The printed verify QR is not affected.
 */
export function ReplacePhotoAsIs({ member, disabled, onReplaced }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const headingId = useId();

  // Release the preview object URL when it changes or the dialog closes.
  useEffect(() => {
    const url = picked?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [picked?.previewUrl]);

  useEffect(() => {
    if (picked) confirmRef.current?.focus();
  }, [picked]);

  const memberName = [member.nickname || member.firstName, member.lastName].filter(Boolean).join(' ');

  const reset = () => {
    setPicked(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const onFileChosen = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const problem = validateAsIsPhotoFile(file);
    if (problem) {
      setError(problem);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setPicked({ file, previewUrl: URL.createObjectURL(file) });
  };

  const cancel = () => {
    if (uploading) return;
    reset();
    setError(null);
    triggerRef.current?.focus();
  };

  const confirm = async () => {
    if (!picked || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const result = await membersService.uploadMemberPhotoAsIs(member.id, picked.file, picked.file.name);
      onReplaced(result);
      toast.success('ID photo replaced as-is', {
        description: `${memberName} (${member.communityId}). The printed QR is unchanged.`,
      });
      reset();
      triggerRef.current?.focus();
    } catch (err) {
      const message = getErrorMessage(err, 'Please try again');
      setError(message);
      // Keep the preview so Confirm can simply be pressed again.
      toast.error('Could not save photo', { description: `${message} Press Confirm to retry.` });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="mt-3">
      <input
        ref={inputRef}
        type="file"
        accept={AS_IS_PHOTO_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-testid="replace-photo-as-is-input"
        onChange={(e) => onFileChosen(e.target.files?.[0])}
      />
      {!picked && (
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          className="min-h-11 border-purple-300 text-purple-800"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
        >
          <ImageUp className="mr-2 h-4 w-4" aria-hidden />
          {REPLACE_PHOTO_AS_IS_LABEL}
        </Button>
      )}

      {picked && (
        <section
          aria-labelledby={headingId}
          className="mt-2 rounded-lg border border-purple-200 bg-white p-3"
        >
          <h5 id={headingId} className="text-base font-semibold text-gray-900">
            Replace photo as-is?
          </h5>
          <p className="mt-1 text-sm text-gray-700">
            <span className="font-medium">{memberName}</span>{' '}
            <span className="font-mono">({member.communityId})</span>
          </p>
          <div className="mt-3 flex justify-center rounded-md bg-gray-100 p-2">
            {/* Real aspect ratio: no square crop in the preview. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={picked.previewUrl}
              alt={`New ID photo for ${memberName}`}
              className="h-auto max-h-80 w-auto max-w-full object-contain"
              onLoad={(e) => {
                const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
                setPicked((prev) => (prev ? { ...prev, width, height } : prev));
              }}
            />
          </div>
          <p className="mt-2 text-sm text-gray-600">
            {picked.file.name}
            {picked.width && picked.height ? ` · ${picked.width} × ${picked.height}` : ''} ·{' '}
            {formatBytes(picked.file.size)}
          </p>
          <p className="mt-1 text-sm text-gray-700">
            Uploads this file exactly as it is — no crop, no resize, no lighting change. The member ID and
            printed QR stay the same.
          </p>
          {error && (
            <p role="alert" className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-800">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Button
              ref={confirmRef}
              type="button"
              className="min-h-11 bg-purple-700 text-white hover:bg-purple-800"
              disabled={uploading}
              onClick={confirm}
            >
              {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
              {uploading ? 'Uploading…' : 'Confirm'}
            </Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={uploading} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </section>
      )}

      {!picked && error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}
