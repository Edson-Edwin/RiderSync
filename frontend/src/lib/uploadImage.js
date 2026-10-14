import { MediaAPI } from '../api';

// Resize once before transfer; store only the returned URL in app/DB records.
export async function uploadImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image smaller than 10 MB.');
  let upload = file;
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
      if (blob) upload = new File([blob], 'image.webp', { type: blob.type });
      canvas.width = canvas.height = 0;
    } finally { bitmap.close(); }
  }
  if (upload.size > 5 * 1024 * 1024) throw new Error('The image is too large to upload. Choose a smaller image.');
  return MediaAPI.upload(upload);
}
