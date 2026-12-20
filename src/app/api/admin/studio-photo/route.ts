import { isAdminRequest } from '@/lib/adminGuard';
import { parseImageDataUrl } from '@/lib/productStore';

/**
 * Turns a shirt photo into a white catalogue shot with a soft shadow, using
 * the Photoroom Image Editing API. Runs on the server so the API key stays
 * secret. Needs PHOTOROOM_API_KEY in the environment (a key starting with
 * "sandbox_" works for testing but adds a watermark).
 */

const PHOTOROOM_URL = 'https://image-api.photoroom.com/v2/edit';

/** Same 3:4 shape as the product cards on the storefront. */
const OUTPUT_SIZE = '1050x1400';

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return Response.json({ error: 'Admin access required.' }, { status: 401 });
  }

  const apiKey = process.env.PHOTOROOM_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'Studio look is not set up yet: PHOTOROOM_API_KEY is missing on the server.' },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as { image?: unknown } | null;
  const parsed = typeof body?.image === 'string' ? parseImageDataUrl(body.image) : null;
  if (!parsed) {
    return Response.json({ error: 'Send the photo as a base64 data URL.' }, { status: 400 });
  }

  const form = new FormData();
  const extension = parsed.mime.split('/')[1] ?? 'jpg';
  form.append('imageFile', new Blob([new Uint8Array(parsed.data)], { type: parsed.mime }), `shirt.${extension}`);
  form.append('background.color', 'FFFFFF');
  form.append('shadow.mode', 'ai.soft');
  form.append('outputSize', OUTPUT_SIZE);
  form.append('padding', '0.12');
  form.append('export.format', 'jpeg');

  let response: Response;
  try {
    response = await fetch(PHOTOROOM_URL, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
      body: form,
    });
  } catch (error) {
    console.error('Photoroom request failed:', error);
    return Response.json({ error: 'Could not reach the photo service. Try again.' }, { status: 502 });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Photoroom error', response.status, detail.slice(0, 500));
    const message =
      response.status === 401 || response.status === 403
        ? 'The Photoroom API key was refused. Check PHOTOROOM_API_KEY.'
        : response.status === 402
          ? 'The Photoroom account has run out of credits.'
          : 'The photo service could not process this photo.';
    return Response.json({ error: message }, { status: 502 });
  }

  const output = Buffer.from(await response.arrayBuffer());
  const mime = response.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
  return Response.json({ image: `data:${mime};base64,${output.toString('base64')}` });
}
