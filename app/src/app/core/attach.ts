import { Attachment } from './models';

export const MAX_FILE_BYTES = 8 * 1024 * 1024;

export interface PreparedFile { name: string; type: string; size: number; b64: string; }

const toB64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Photos are shrunk (max 1600 px, JPEG) so the repository stays small; PDFs are kept as they are. */
export async function prepareFile(file: File): Promise<PreparedFile> {
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isImage && !isPdf) throw new Error(`${file.name}: only PDF or image files can be attached`);
  if (isImage && file.type !== 'image/svg+xml') {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not read image'))), 'image/jpeg', 0.82));
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return { name, type: 'image/jpeg', size: blob.size, b64: toB64(await blob.arrayBuffer()) };
  }
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than ${MAX_FILE_BYTES / 1048576} MB`);
  return { name: file.name, type: isPdf ? 'application/pdf' : file.type, size: file.size, b64: toB64(await file.arrayBuffer()) };
}

export const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-60);
export const toAttachment = (p: PreparedFile, path: string): Attachment => ({ name: p.name, path, type: p.type, size: p.size });
