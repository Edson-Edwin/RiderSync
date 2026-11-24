import { photoBytes } from './RecapPreview';

export async function encodeRecapPhoto(file) {
  if (!file || !['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPEG or PNG photo.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo of 10 MB or less.');
  let blob = file;
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    try {
      for (const edge of [1600, 1000, 640]) {
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75));
        if (blob && blob.size <= photoBytes) break;
      }
    } finally { bitmap.close(); canvas.width = canvas.height = 0; }
  }
  if (!blob || blob.size > photoBytes) throw new Error('Choose a photo of 320 KiB or less, up to 1600 pixels per side.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read this photo.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}
