// PROFILE PICTURES — each person sets their own picture; colleagues see it in chat, the staff list and on ID cards.
// Pictures are cut to a square and made small on the phone before sending (fast on slow internet).
import { get, put } from './store.js';

const cache = new Map(); // `${id}:${photoAt}` -> Promise<dataURL|null>

export function photoOf(userId, photoAt) {
  const key = `${userId}:${photoAt || ''}`;
  if (!cache.has(key)) cache.set(key, get(`/users/${userId}/photo`).then((r) => r.photo || null).catch(() => { cache.delete(key); return null; }));
  return cache.get(key);
}
export function forget(userId) { for (const k of cache.keys()) if (k.startsWith(`${userId}:`)) cache.delete(k); }

// File -> square JPEG data URL (size x size)
export function squareImage(file, size = 360) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error('Choose a picture')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
      // tall photos: keep the head and shoulders (take the square from near the top, not the middle)
      const top = img.height > img.width ? Math.round((img.height - s) * 0.12) : (img.height - s) / 2;
      g.drawImage(img, (img.width - s) / 2, top, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that picture')); };
    img.src = url;
  });
}

export async function setMyPhoto(file) {
  const photo = file ? await squareImage(file) : null;
  await put('/auth/me/photo', { photo });
  return photo;
}

// Fill every <img data-photo-user="id" data-photo-at="..."> inside el
export function fillPhotos(el) {
  el.querySelectorAll('img[data-photo-user]').forEach(async (img) => {
    const src = await photoOf(img.dataset.photoUser, img.dataset.photoAt);
    if (src) { img.src = src; img.classList.add('on'); }
  });
}
