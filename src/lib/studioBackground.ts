/**
 * Turns a shirt photo (for example on the shop's grass wall) into a clean
 * studio shot: the shirt cut out, centred on white, with a soft floor shadow,
 * matching the catalogue photos on the storefront.
 *
 * Runs entirely in the admin's browser:
 * 1. BiRefNet-lite (MIT licence) cuts the shirt out of its background.
 * 2. The cut-out is centred on a white canvas with an elliptical shadow below.
 *
 * The model is downloaded once from Hugging Face and then cached by the
 * browser, so the first use is slow and later uses take a few seconds.
 */

const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const MODEL_ID = 'onnx-community/BiRefNet_lite-ONNX';

/** Same 3:4 shape as the product cards on the storefront. */
const OUT_WIDTH = 1050;
const OUT_HEIGHT = 1400;
const OUT_QUALITY = 0.9;

type ProgressHandler = (message: string) => void;

interface RawImageLike {
  toCanvas(): HTMLCanvasElement | OffscreenCanvas;
}
type Segmenter = (input: string) => Promise<RawImageLike[] | RawImageLike>;

interface Backend {
  device: 'webgpu' | 'wasm';
  dtype: 'fp16' | 'fp32';
}

/**
 * Tried in order. Some GPUs (e.g. many Macs) hit WebGPU shader limits with
 * this model, and the CPU (wasm) runtime may not run the half-size model, so
 * each failure falls through to the next, ending with the full model on CPU.
 */
function backendsToTry(): Backend[] {
  const backends: Backend[] = [];
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    backends.push({ device: 'webgpu', dtype: 'fp16' });
  }
  backends.push({ device: 'wasm', dtype: 'fp16' }, { device: 'wasm', dtype: 'fp32' });
  return backends;
}

/** Index into backendsToTry() of the first backend that has not failed. */
let backendIndex = 0;
const segmenters = new Map<number, Promise<Segmenter>>();

function loadSegmenter(index: number, onProgress?: ProgressHandler): Promise<Segmenter> {
  let promise = segmenters.get(index);
  if (!promise) {
    const backend = backendsToTry()[index];
    promise = (async () => {
      const transformers = await import(/* webpackIgnore: true */ TRANSFORMERS_URL);
      const loaded: Record<string, number> = {};
      const total: Record<string, number> = {};

      return transformers.pipeline('background-removal', MODEL_ID, {
        device: backend.device,
        dtype: backend.dtype,
        progress_callback: (event: { status: string; file?: string; loaded?: number; total?: number }) => {
          if (event.status !== 'progress' || !event.file) return;
          loaded[event.file] = event.loaded ?? 0;
          total[event.file] = event.total ?? 0;
          const done = Object.values(loaded).reduce((a, b) => a + b, 0);
          const all = Object.values(total).reduce((a, b) => a + b, 0);
          if (all > 0) {
            onProgress?.(`Downloading cut-out model… ${Math.round((done / all) * 100)}% (first time only)`);
          }
        },
      }) as Promise<Segmenter>;
    })();
    promise.catch(() => segmenters.delete(index));
    segmenters.set(index, promise);
  }
  return promise;
}

/** Runs the cut-out, moving to the next backend whenever one fails. */
async function cutOut(imageUrl: string, onProgress?: ProgressHandler): Promise<HTMLCanvasElement> {
  const backends = backendsToTry();
  let lastError: unknown = null;

  while (backendIndex < backends.length) {
    try {
      onProgress?.('Loading cut-out model…');
      const segmenter = await loadSegmenter(backendIndex, onProgress);
      onProgress?.('Cutting out the shirt…');
      const result = await segmenter(imageUrl);
      return toHtmlCanvas((Array.isArray(result) ? result[0] : result).toCanvas());
    } catch (error) {
      console.warn(`Cut-out failed on ${backends[backendIndex].device}/${backends[backendIndex].dtype}, trying next.`, error);
      lastError = error;
      segmenters.delete(backendIndex);
      backendIndex += 1;
    }
  }

  backendIndex = 0;
  throw lastError instanceof Error ? lastError : new Error('This browser could not cut out the shirt.');
}

/** Finds the box around the visible (non-transparent) pixels of the cut-out. */
function alphaBounds(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot process the photo.');
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error('No shirt was found in this photo.');
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function toHtmlCanvas(source: HTMLCanvasElement | OffscreenCanvas): HTMLCanvasElement {
  if (source instanceof HTMLCanvasElement) return source;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext('2d')?.drawImage(source, 0, 0);
  return canvas;
}

/**
 * Takes any image (data URL or same-site URL) and returns a JPEG data URL of
 * the shirt on a white studio background with a soft shadow underneath.
 */
export async function putOnWhite(imageUrl: string, onProgress?: ProgressHandler): Promise<string> {
  const cutout = await cutOut(imageUrl, onProgress);
  const bounds = alphaBounds(cutout);

  onProgress?.('Finishing the photo…');
  const canvas = document.createElement('canvas');
  canvas.width = OUT_WIDTH;
  canvas.height = OUT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot process the photo.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, OUT_WIDTH, OUT_HEIGHT);

  // Fit the shirt into ~86% of the width / 64% of the height, in the upper part,
  // leaving room for the shadow below — like the catalogue shots.
  const scale = Math.min((OUT_WIDTH * 0.86) / bounds.width, (OUT_HEIGHT * 0.64) / bounds.height);
  const drawWidth = bounds.width * scale;
  const drawHeight = bounds.height * scale;
  const drawX = (OUT_WIDTH - drawWidth) / 2;
  const drawY = OUT_HEIGHT * 0.1 + (OUT_HEIGHT * 0.64 - drawHeight) / 2;
  const bottom = drawY + drawHeight;

  // Soft elliptical floor shadow a little below the hem.
  const shadowY = bottom + OUT_HEIGHT * 0.035;
  const shadowRadiusX = drawWidth * 0.36;
  const shadowRadiusY = OUT_HEIGHT * 0.014;
  ctx.save();
  ctx.filter = 'blur(14px)';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  ctx.ellipse(OUT_WIDTH / 2, shadowY, shadowRadiusX, shadowRadiusY, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // A very light contact shadow so the shirt doesn't look pasted on.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.12)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.drawImage(cutout, bounds.x, bounds.y, bounds.width, bounds.height, drawX, drawY, drawWidth, drawHeight);
  ctx.restore();

  return canvas.toDataURL('image/jpeg', OUT_QUALITY);
}
