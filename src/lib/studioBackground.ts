/**
 * Turns a shirt photo (for example on the shop's grass wall) into a clean
 * studio shot: white background with a soft shadow, matching the catalogue
 * photos on the storefront. The work is done by /api/admin/studio-photo,
 * which calls the Photoroom API.
 */

type ProgressHandler = (message: string) => void;

/** Reads any image URL (data URL or same-site URL) into a data URL. */
async function toDataUrl(imageUrl: string): Promise<string> {
  if (imageUrl.startsWith('data:')) return imageUrl;
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error('Could not load the current photo.');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the current photo.'));
    reader.readAsDataURL(blob);
  });
}

/** Returns a JPEG data URL of the shirt on white with a soft shadow. */
export async function putOnWhite(imageUrl: string, onProgress?: ProgressHandler): Promise<string> {
  onProgress?.('Making the studio photo… (a few seconds)');
  const image = await toDataUrl(imageUrl);

  const response = await fetch('/api/admin/studio-photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image }),
  });
  const result = (await response.json().catch(() => null)) as { image?: string; error?: string } | null;

  if (!response.ok || !result?.image) {
    throw new Error(result?.error ?? 'Could not make the studio photo. Try again.');
  }
  return result.image;
}
