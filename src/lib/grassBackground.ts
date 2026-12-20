/**
 * Puts a shirt photo on a turf background, so studio shots (white background)
 * match the photos taken on the shop's grass wall.
 *
 * Runs entirely in the admin's browser:
 * 1. BiRefNet-lite (MIT licence) cuts the shirt out of its background.
 * 2. The cut-out is centred on a turf texture drawn on a canvas, with a soft
 *    shadow and the same flash-style lighting as the real photos.
 *
 * The model (~115 MB) is downloaded once from Hugging Face and then cached by
 * the browser, so the first use is slow and later uses take a few seconds.
 */

const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const MODEL_ID = 'onnx-community/BiRefNet_lite-ONNX';

/** Same 3:4 shape as the product cards on the storefront. */
const OUT_WIDTH = 1050;
const OUT_HEIGHT = 1400;
const OUT_QUALITY = 0.86;

type ProgressHandler = (message: string) => void;

interface RawImageLike {
  toCanvas(): HTMLCanvasElement | OffscreenCanvas;
}
type Segmenter = (input: string) => Promise<RawImageLike[] | RawImageLike>;

let segmenterPromise: Promise<Segmenter> | null = null;

function loadSegmenter(onProgress?: ProgressHandler): Promise<Segmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const transformers = await import(/* webpackIgnore: true */ TRANSFORMERS_URL);
      const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
      const loaded: Record<string, number> = {};
      const total: Record<string, number> = {};

      return transformers.pipeline('background-removal', MODEL_ID, {
        device: hasWebGpu ? 'webgpu' : 'wasm',
        dtype: 'fp16',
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
    })().catch((error) => {
      segmenterPromise = null;
      throw error;
    });
  }
  return segmenterPromise;
}

/** Small seeded random generator, so every photo gets the same turf. */
function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function drawTurf(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(20260);

  ctx.fillStyle = '#2c5219';
  ctx.fillRect(0, 0, width, height);

  // Dense, short artificial-turf blades in several layers of green.
  const blades = Math.round((width * height) / 9);
  ctx.lineCap = 'round';
  for (let i = 0; i < blades; i += 1) {
    const x = random() * width;
    const y = random() * height;
    const length = 5 + random() * 11;
    const angle = -Math.PI / 2 + (random() - 0.5) * 1.4;
    const hue = 78 + random() * 26;
    const saturation = 38 + random() * 28;
    const lightness = 16 + random() * 30;

    ctx.strokeStyle = `hsl(${hue} ${saturation}% ${lightness}%)`;
    ctx.lineWidth = 1.2 + random() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    ctx.stroke();
  }

  // A few pale, sun-bleached tips like on real turf.
  for (let i = 0; i < blades / 14; i += 1) {
    const x = random() * width;
    const y = random() * height;
    ctx.fillStyle = `hsla(${70 + random() * 20} 45% ${55 + random() * 15}% / 0.55)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  // Camera-flash look: bright centre, darker corners.
  const flash = ctx.createRadialGradient(
    width / 2, height * 0.45, width * 0.1,
    width / 2, height * 0.5, Math.hypot(width, height) * 0.6,
  );
  flash.addColorStop(0, 'rgba(255, 255, 220, 0.16)');
  flash.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
  flash.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
  ctx.fillStyle = flash;
  ctx.fillRect(0, 0, width, height);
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
 * the shirt on turf.
 */
export async function putOnGrass(imageUrl: string, onProgress?: ProgressHandler): Promise<string> {
  onProgress?.('Loading cut-out model…');
  const segmenter = await loadSegmenter(onProgress);

  onProgress?.('Cutting out the shirt…');
  const result = await segmenter(imageUrl);
  const cutout = toHtmlCanvas((Array.isArray(result) ? result[0] : result).toCanvas());
  const bounds = alphaBounds(cutout);

  onProgress?.('Adding the grass…');
  const canvas = document.createElement('canvas');
  canvas.width = OUT_WIDTH;
  canvas.height = OUT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot process the photo.');

  drawTurf(ctx, OUT_WIDTH, OUT_HEIGHT);

  // Fit the shirt into ~84% of the width / 80% of the height, a bit below centre.
  const scale = Math.min((OUT_WIDTH * 0.84) / bounds.width, (OUT_HEIGHT * 0.8) / bounds.height);
  const drawWidth = bounds.width * scale;
  const drawHeight = bounds.height * scale;
  const drawX = (OUT_WIDTH - drawWidth) / 2;
  const drawY = (OUT_HEIGHT - drawHeight) / 2 + OUT_HEIGHT * 0.03;

  // Soft drop shadow, as if the shirt hangs just in front of the turf wall.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 38;
  ctx.shadowOffsetX = 10;
  ctx.shadowOffsetY = 18;
  ctx.drawImage(cutout, bounds.x, bounds.y, bounds.width, bounds.height, drawX, drawY, drawWidth, drawHeight);
  ctx.restore();

  return canvas.toDataURL('image/jpeg', OUT_QUALITY);
}
