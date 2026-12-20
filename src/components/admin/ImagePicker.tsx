'use client';

import { useRef, useState } from 'react';
import { Camera, ImageOff, ImageUp, Loader2, Trees, Undo2 } from 'lucide-react';
import { fileToDataUrl } from '@/lib/clientImage';
import { putOnGrass } from '@/lib/grassBackground';

interface ImagePickerProps {
  label: string;
  hint?: string;
  /** Photo already stored for the product. */
  currentUrl?: string | null;
  /** Photo picked in this session, not uploaded yet. */
  dataUrl?: string | null;
  onChange: (dataUrl: string | null) => void;
  required?: boolean;
}

export default function ImagePicker({
  label,
  hint,
  currentUrl,
  dataUrl,
  onChange,
  required = false,
}: ImagePickerProps) {
  /** Opens the camera directly on phones. */
  const cameraRef = useRef<HTMLInputElement>(null);
  /** Opens the photo library / files, so saved pictures can be uploaded. */
  const uploadRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [grassStatus, setGrassStatus] = useState<string | null>(null);
  /** The photo as it was before the grass was added, so it can be undone. */
  const [beforeGrass, setBeforeGrass] = useState<string | null>(null);
  const [grassApplied, setGrassApplied] = useState(false);

  const preview = dataUrl ?? currentUrl ?? null;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setGrassApplied(false);
      onChange(await fileToDataUrl(file));
    } catch (pickerError) {
      setError(pickerError instanceof Error ? pickerError.message : 'That photo could not be read.');
    } finally {
      setBusy(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (uploadRef.current) uploadRef.current.value = '';
    }
  };

  const handleGrass = async () => {
    const source = dataUrl ?? currentUrl;
    if (!source) return;
    setError(null);
    setGrassStatus('Starting…');
    try {
      const result = await putOnGrass(source, setGrassStatus);
      setBeforeGrass(dataUrl ?? null);
      setGrassApplied(true);
      onChange(result);
    } catch (grassError) {
      console.error('Grass background failed:', grassError);
      setError(grassError instanceof Error ? grassError.message : 'Could not add the grass background.');
    } finally {
      setGrassStatus(null);
    }
  };

  const undoGrass = () => {
    onChange(beforeGrass);
    setGrassApplied(false);
  };

  const working = busy || grassStatus !== null;

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <label className="text-sm font-bold text-white">
          {label}
          {required && <span className="ml-1 text-emerald-400">*</span>}
        </label>
        {hint && <span className="text-xs font-medium text-white/45">{hint}</span>}
      </div>

      <div className="flex items-center gap-4">
        <div className="h-24 w-20 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-[#162a45]">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="grid h-full w-full place-items-center text-white/25">
              <Camera size={22} />
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              disabled={working}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-3 text-sm font-black text-[#081120] transition active:scale-[0.98] disabled:opacity-60"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <ImageUp size={16} />}
              {busy ? 'Preparing…' : 'Upload photo'}
            </button>
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              disabled={working}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-emerald-400/60 px-3 text-sm font-black text-emerald-200 transition active:scale-[0.98] disabled:opacity-60"
            >
              <Camera size={16} />
              Take photo
            </button>
          </div>

          {preview && !grassApplied && (
            <button
              type="button"
              onClick={handleGrass}
              disabled={working}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 text-xs font-bold text-emerald-200 transition active:scale-[0.98] disabled:opacity-60"
            >
              {grassStatus ? <Loader2 size={14} className="animate-spin" /> : <Trees size={14} />}
              {grassStatus ? 'Working…' : 'Grass background'}
            </button>
          )}

          {grassStatus && <p className="text-[11px] font-semibold text-emerald-200/80">{grassStatus}</p>}

          {grassApplied && (
            <button
              type="button"
              onClick={undoGrass}
              disabled={working}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-xs font-bold text-white/80 transition active:scale-[0.98]"
            >
              <Undo2 size={14} />
              Undo grass
            </button>
          )}

          {dataUrl && (
            <button
              type="button"
              onClick={() => {
                setGrassApplied(false);
                onChange(null);
              }}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-xs font-bold text-white/80 transition active:scale-[0.98]"
            >
              <ImageOff size={14} />
              Remove new photo
            </button>
          )}
        </div>
      </div>

      <input
        ref={uploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => handleFile(event.target.files?.[0])}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => handleFile(event.target.files?.[0])}
      />

      {error && <p className="mt-2 text-xs font-semibold text-red-300">{error}</p>}
    </div>
  );
}
