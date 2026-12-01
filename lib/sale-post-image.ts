import { wrap } from './shipping-label';

// PROTOTYPE (branch prototype/sale-items): the image a jastiper posts to
// WhatsApp for one sale item. The price is drawn INTO the photo, not only
// written in the caption: WhatsApp on iPhone often drops the text when an
// image is shared with a caption, and a status or a forwarded photo has no
// caption at all. Web only, like the receipts (lib/receipt-image.ts).
//
// 1080 wide. The whole photo is kept at its own proportions, never
// cropped (decided 2026-12-01); the price band goes underneath it.

const W = 1080;
const BAND_H = 270;
const ORANGE = '#e36200';
const DARK = '#1f2937';
const MUTED = '#6b7280';
const SALE_RED = '#dc2626';
const WATERMARK_ALPHA = 0.1;
const FONT = (size: number, weight: 400 | 600 | 700 = 400) =>
  `${weight === 700 ? 'bold ' : weight === 600 ? '600 ' : ''}${size}px ${
    weight === 700 ? 'Inter_700Bold' : weight === 600 ? 'Inter_600SemiBold' : 'Inter_400Regular'
  }, Inter, sans-serif`;

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image failed to load'));
    image.src = src;
  });
}

async function blobToImage(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    return await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not create the image'))), type, quality)
  );
}

/** Shrinks a photo straight from the camera to at most 1600px on its long side, as JPEG. */
export async function shrinkPhoto(file: Blob) {
  const image = await blobToImage(file);
  const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * ratio);
  canvas.height = Math.round(image.height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return toBlob(canvas, 'image/jpeg', 0.82);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export type SalePostContent = {
  photo: Blob;
  kode: string;
  nama: string;
  /** Already formatted, e.g. "IDR 96.000". */
  harga: string;
  /** The usual price outside the event, formatted, drawn struck through;
   * null when not given or not higher than the event price. */
  hargaNormal: string | null;
  /** e.g. "Hemat 35%", on the photo; null when there's no comparison. */
  hemat: string | null;
  /** Small line under the price, e.g. "Sudah termasuk fee jastip". */
  note: string;
  shopName: string;
  logo: string | null;
};

export async function renderSalePost(
  content: SalePostContent
): Promise<{ blob: Blob; width: number; height: number }> {
  await Promise.all(
    [FONT(24), FONT(32), FONT(40, 600), FONT(48, 700), FONT(96, 700)].map((f) => document.fonts.load(f))
  ).catch(() => {});
  const [photo, logo] = await Promise.all([
    blobToImage(content.photo),
    content.logo ? loadImage(content.logo).catch(() => null) : Promise.resolve(null),
  ]);

  // The photo at full width and its own height; the band below it.
  const PHOTO_H = Math.round((W * photo.height) / photo.width);
  const H = PHOTO_H + BAND_H;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // The whole photo, uncropped.
  ctx.drawImage(photo, 0, 0, W, PHOTO_H);

  // Watermark: the jastiper's logo (or shop name), large and faint across
  // the middle of the photo, so a reposted copy still shows whose it is.
  // In the middle rather than a corner, where it would be easy to crop off.
  ctx.save();
  ctx.globalAlpha = WATERMARK_ALPHA;
  // A soft glow keeps a dark logo visible on a dark photo and vice versa.
  ctx.shadowColor = 'rgba(255,255,255,0.7)';
  ctx.shadowBlur = 18;
  if (logo) {
    const ratio = Math.min(600 / logo.width, 380 / logo.height);
    const lw = logo.width * ratio;
    const lh = logo.height * ratio;
    ctx.drawImage(logo, (W - lw) / 2, (PHOTO_H - lh) / 2, lw, lh);
  } else if (content.shopName) {
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.font = FONT(96, 700);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(content.shopName, W / 2, PHOTO_H / 2, W - 120);
  }
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  // Item code, top right: big enough to read in a chat thumbnail.
  ctx.font = FONT(48, 700);
  const kw = ctx.measureText(content.kode).width + 64;
  ctx.fillStyle = ORANGE;
  roundRect(ctx, W - 36 - kw, 36, kw, 88, 44);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(content.kode, W - 36 - kw / 2, 82);
  ctx.textAlign = 'left';

  // Savings badge, bottom left of the photo.
  if (content.hemat) {
    ctx.textBaseline = 'middle';
    ctx.font = FONT(48, 700);
    const hw = ctx.measureText(content.hemat).width + 64;
    ctx.fillStyle = SALE_RED;
    roundRect(ctx, 36, PHOTO_H - 36 - 88, hw, 88, 44);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(content.hemat, 36 + hw / 2, PHOTO_H - 36 - 44);
    ctx.textAlign = 'left';
  }

  // Price band.
  ctx.textBaseline = 'alphabetic';
  const x = 56;
  let y = PHOTO_H + 64;
  if (content.nama.trim()) {
    ctx.font = FONT(40, 600);
    ctx.fillStyle = DARK;
    const line = wrap(ctx, content.nama.trim(), W - x * 2)[0];
    ctx.fillText(line, x, y, W - x * 2);
    y += 100;
  } else {
    y += 48;
  }
  // The event price, big, with the normal price struck through beside it.
  // Both shrink together if they don't fit on one line.
  const room = W - x * 2;
  const gap = 28;
  let size = 96;
  let normalSize = 48;
  const widths = () => {
    ctx.font = FONT(size, 700);
    const pw = ctx.measureText(content.harga).width;
    ctx.font = FONT(normalSize, 600);
    const nw = content.hargaNormal ? ctx.measureText(content.hargaNormal).width + gap : 0;
    return [pw, nw];
  };
  let [priceW, normalW] = widths();
  while (priceW + normalW > room && size > 60) {
    size -= 4;
    normalSize = Math.round(size / 2);
    [priceW, normalW] = widths();
  }
  ctx.font = FONT(size, 700);
  ctx.fillStyle = ORANGE;
  ctx.fillText(content.harga, x, y, room);
  if (content.hargaNormal) {
    const nx = x + priceW + gap;
    ctx.font = FONT(normalSize, 600);
    ctx.fillStyle = MUTED;
    ctx.fillText(content.hargaNormal, nx, y, room - priceW - gap);
    const strikeY = y - normalSize * 0.36;
    ctx.strokeStyle = SALE_RED;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(nx - 4, strikeY);
    ctx.lineTo(nx + Math.min(normalW - gap, room - priceW - gap) + 4, strikeY);
    ctx.stroke();
  }
  y += 50;
  ctx.font = FONT(32);
  ctx.fillStyle = MUTED;
  ctx.fillText(content.note, x, y, W - x * 2);
  y += 34;
  ctx.font = FONT(24);
  ctx.fillStyle = '#9ca3af';
  ctx.fillText('Powered by Justipers app', x, y, W - x * 2);

  return { blob: await toBlob(canvas, 'image/jpeg', 0.88), width: W, height: H };
}

export const canSharePosts = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/**
 * Opens the phone's share sheet with the images (and caption), where the
 * jastiper picks WhatsApp, then the groups and "My status". Must be called
 * straight from the tap: browsers only allow the share sheet during a user
 * gesture, so the images have to be rendered already.
 */
export async function sharePosts(
  files: Array<{ blob: Blob; name: string }>,
  text: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  // The caption also goes to the clipboard: WhatsApp on iPhone often drops
  // text shared together with an image, so it can be pasted instead. Not
  // awaited, so the share sheet still opens within the tap.
  navigator.clipboard?.writeText(text).catch(() => {});
  const list = files.map((f) => new File([f.blob], f.name, { type: f.blob.type || 'image/jpeg' }));
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (!nav.share || !nav.canShare?.({ files: list })) return 'unsupported';
  try {
    await nav.share({ files: list, text });
    return 'shared';
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return 'cancelled';
    // Some browsers refuse files + text together; try the images alone.
    try {
      await nav.share({ files: list });
      return 'shared';
    } catch (again) {
      return (again as Error)?.name === 'AbortError' ? 'cancelled' : 'unsupported';
    }
  }
}

/** Fallback where there's no share sheet (desktop): download the images. */
export function downloadPosts(files: Array<{ blob: Blob; name: string }>) {
  for (const f of files) {
    const url = URL.createObjectURL(f.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = f.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
