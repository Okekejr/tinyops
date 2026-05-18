'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import Cropper from 'react-easy-crop';
import type { Area, Point } from 'react-easy-crop';
import { Upload, ZoomOut, ZoomIn, X, Camera, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { getCroppedImg } from '@/lib/crop-image';
import { formatErrorForUser } from '@/lib/format-error';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';

type ModalState = 'dropzone' | 'crop' | 'uploading';

interface AvatarUploadModalProps {
  open: boolean;
  onClose: () => void;
  currentAvatarUrl: string | null;
  currentGithubAvatarUrl: string | null;
  onAvatarChange: (newAvatarUrl: string | null) => void;
}

const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2MB
const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function AvatarUploadModal({
  open,
  onClose,
  currentAvatarUrl,
  currentGithubAvatarUrl,
  onAvatarChange,
}: AvatarUploadModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const [state, setState] = useState<ModalState>('dropzone');
  const [fileError, setFileError] = useState('');
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedArea, setCroppedArea] = useState<Area | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [pendingPublicUrl, setPendingPublicUrl] = useState<string | null>(null);
  const [confirmCountdown, setConfirmCountdown] = useState(0);
  const [croppedPreview, setCroppedPreview] = useState<string | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);

  const announce = useCallback((msg: string) => {
    if (announcerRef.current) announcerRef.current.textContent = msg;
  }, []);

  const resetState = useCallback(() => {
    setState('dropzone');
    setFileError('');
    setImageSrc(null);
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCroppedArea(null);
    setUploadProgress(0);
    setUploadError('');
    setConfirmRemove(false);
    setPendingKey(null);
  }, []);

  useEffect(() => {
    if (!open) resetState();
  }, [open, resetState]);

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [open]);

  useEffect(() => {
    if (confirmRemove) {
      setConfirmCountdown(3);
      const interval = setInterval(() => {
        setConfirmCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            setConfirmRemove(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    }
    setConfirmCountdown(0);
  }, [confirmRemove]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (state === 'crop') {
          setState('dropzone');
          setImageSrc(null);
          announce('Returned to file selection');
        } else if (state === 'dropzone') {
          onClose();
        }
      }
      if (e.key === 'Tab') {
        const focusable = modalRef.current?.querySelectorAll<HTMLElement>(
          'button, [tabindex="0"], input:not([type="hidden"]), [role="slider"]',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [state, onClose, announce],
  );

  const validateFile = (file: File): string | null => {
    if (!ACCEPTED_TYPES.includes(file.type)) return 'File must be PNG, JPG, or WebP';
    if (file.size > MAX_FILE_SIZE) return `File must be under 2MB. Yours is ${(file.size / 1024 / 1024).toFixed(1)}MB.`;
    return null;
  };

  const handleFileSelect = (file: File) => {
    setFileError('');
    const error = validateFile(file);
    if (error) {
      setFileError(error);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImageSrc(reader.result as string);
      setState('crop');
      announce('Image selected, crop to adjust');
    };
    reader.readAsDataURL(file);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelect(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) handleFileSelect(file);
        return;
      }
    }
  };

  const onCropComplete = useCallback((_: Area, croppedPixels: Area) => {
    setCroppedArea(croppedPixels);
    if (imageSrc) {
      getCroppedImg(imageSrc, croppedPixels)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          setCroppedPreview((prev) => { if (prev) URL.revokeObjectURL(prev); return url; });
        })
        .catch((e) => { toast.error(formatErrorForUser(e)); });
    }
  }, [imageSrc]);

  const handleSaveAvatar = async () => {
    if (!imageSrc || !croppedArea) return;
    setState('uploading');
    setUploadError('');
    setUploadProgress(0);
    announce('Uploading avatar');

    try {
      const blob = await getCroppedImg(imageSrc, croppedArea);
      const contentType = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

      let presign: { uploadUrl: string; key: string; publicUrl: string };
      try {
        presign = await apiClient.getAvatarUploadUrl(contentType);
      } catch (e: unknown) {
        const status = (e as { status?: number }).status;
        const msg = (status === 503 || status === 500)
          ? 'Avatar uploads are not available yet. Contact your admin.'
          : formatErrorForUser(e);
        setUploadError(msg);
        setState('crop');
        return;
      }

      await apiClient.uploadToPresignedUrl(presign.uploadUrl, blob, contentType, setUploadProgress);

      let confirmed = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await apiClient.confirmAvatarUpload(presign.key);
          confirmed = true;
          break;
        } catch {
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1000));
        }
      }

      if (!confirmed) {
        setPendingKey(presign.key);
        setPendingPublicUrl(presign.publicUrl);
        setUploadError('Your image was uploaded but we couldn\'t save it. Try again.');
        setState('crop');
        return;
      }

      onAvatarChange(presign.publicUrl);
      toast.success('Avatar updated');
      announce('Avatar uploaded successfully');
      onClose();
    } catch (e) {
      setUploadError(formatErrorForUser(e));
      setState('crop');
    }
  };

  const handleRetryConfirm = async () => {
    if (!pendingKey) return;
    setState('uploading');
    setUploadError('');
    setUploadProgress(100);

    try {
      const result = await apiClient.confirmAvatarUpload(pendingKey);
      onAvatarChange(result.avatarUrl || pendingPublicUrl);
      toast.success('Avatar updated');
      onClose();
    } catch (e) {
      setUploadError(formatErrorForUser(e));
      setState('crop');
    }
  };

  const handleRemoveAvatar = async () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    setRemoving(true);
    try {
      await apiClient.deleteOrgAvatar();
      onAvatarChange(null);
      toast.success('Custom avatar removed');
      onClose();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setRemoving(false);
      setConfirmRemove(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        key="avatar-modal-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-label="Upload organization avatar"
          initial={prefersReducedMotion ? { opacity: 0 } : { scale: 0.95, opacity: 0 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { scale: 1, opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.95, opacity: 0 }}
          transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
          className="w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        >
          <div className="flex items-center justify-between mb-5">
            <h3 className="text-sm font-medium text-content-primary">Upload Organization Avatar</h3>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary transition-colors"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div aria-live="polite" ref={announcerRef} className="sr-only" />

          {state === 'dropzone' && (
            <div className="space-y-4">
              <div
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
                onDrop={handleDrop}
                tabIndex={0}
                role="button"
                aria-label="Drop an image here or click to browse"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
                className={cn(
                  'relative h-48 rounded-xl border-2 border-dashed flex flex-col items-center justify-center cursor-pointer transition-colors',
                  'border-edge hover:border-edge-secondary',
                )}
              >
                <Upload className="h-6 w-6 text-content-tertiary mb-3" />
                <p className="text-sm text-content-secondary">
                  Drag an image here, or <span className="text-accent">browse</span>
                </p>
                <p className="text-2xs text-content-tertiary mt-1">
                  PNG, JPG, or WebP. Max 2MB. Or paste from clipboard.
                </p>
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleInputChange}
                  className="hidden"
                  aria-label="Upload avatar image"
                />
              </div>

              {fileError && (
                <p className="text-2xs text-danger" role="alert">{fileError}</p>
              )}

              {currentAvatarUrl && (
                <div className="flex items-center gap-3 pt-2">
                  <img
                    src={currentAvatarUrl}
                    alt="Current avatar"
                    className="h-7 w-7 rounded-lg object-cover border border-edge"
                  />
                  {!confirmRemove ? (
                    <button
                      onClick={handleRemoveAvatar}
                      className="text-2xs text-danger hover:text-danger/80 transition-colors"
                    >
                      Remove current avatar
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      {currentGithubAvatarUrl && (
                        <span className="text-2xs text-content-tertiary">Will revert to GitHub avatar</span>
                      )}
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={handleRemoveAvatar}
                        disabled={removing}
                      >
                        {removing ? 'Removing...' : `Confirm (${confirmCountdown}s)`}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmRemove(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {state === 'crop' && imageSrc && (
            <div className="space-y-4">
              <div className="relative h-64 rounded-xl overflow-hidden bg-surface-tertiary">
                <Cropper
                  image={imageSrc}
                  crop={crop}
                  zoom={zoom}
                  aspect={1}
                  cropShape="rect"
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={onCropComplete}
                  style={{
                    cropAreaStyle: { borderRadius: '0.75rem' },
                  }}
                />
              </div>

              <div className="flex items-center gap-3">
                <ZoomOut className="h-3.5 w-3.5 text-content-tertiary" />
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(parseFloat(e.target.value))}
                  className="flex-1 h-1.5 accent-accent"
                  aria-label="Zoom level"
                  aria-valuetext={`${zoom.toFixed(1)}x zoom`}
                />
                <ZoomIn className="h-3.5 w-3.5 text-content-tertiary" />
              </div>

              <div className="flex items-center gap-4">
                <span className="text-2xs text-content-tertiary">Preview:</span>
                <div className="h-16 w-16 rounded-xl overflow-hidden border border-edge bg-surface-secondary">
                  {croppedPreview && <img src={croppedPreview} alt="Preview 64px" className="h-full w-full object-cover" />}
                </div>
                <div className="h-7 w-7 rounded-lg overflow-hidden border border-edge bg-surface-secondary">
                  {croppedPreview && <img src={croppedPreview} alt="Preview 28px" className="h-full w-full object-cover" />}
                </div>
              </div>

              {uploadError && (
                <p className="text-2xs text-danger" role="alert">{uploadError}</p>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button variant="ghost" size="sm" onClick={() => { setState('dropzone'); setImageSrc(null); setUploadError(''); }}>
                  Choose different
                </Button>
                <div className="flex gap-2">
                  {pendingKey && (
                    <Button size="sm" onClick={handleRetryConfirm}>
                      Retry save
                    </Button>
                  )}
                  <Button size="sm" onClick={handleSaveAvatar}>
                    <Camera className="h-3.5 w-3.5" />
                    Save avatar
                  </Button>
                </div>
              </div>
            </div>
          )}

          {state === 'uploading' && (
            <div className="space-y-4">
              <div className="relative h-64 rounded-xl overflow-hidden bg-surface-tertiary flex items-center justify-center">
                <div className="text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-2" />
                  <p className="text-sm text-content-secondary">Uploading... {uploadProgress}%</p>
                </div>
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-surface-secondary">
                  <div
                    className="h-full bg-accent transition-all duration-300"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    xhrRef.current?.abort();
                    xhrRef.current = null;
                    setState('crop');
                    setUploadProgress(0);
                    announce('Upload cancelled');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
