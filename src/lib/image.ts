/** 사진을 가로 maxWidth 이하의 WebP/JPEG로 줄인다. Firestore 문서 한도(1MB)를 넘지 않게 화질을 맞춘다. */
export async function shrinkImage(file: Blob, maxWidth: number, maxChars: number): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('이 사진은 열 수 없습니다. JPG나 PNG 파일로 올려 주세요.');
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  for (let width = Math.min(maxWidth, bitmap.width); width >= 160; width *= 0.8) {
    canvas.width = Math.round(width);
    canvas.height = Math.round((bitmap.height * width) / bitmap.width);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.7, 0.55]) {
      let url = canvas.toDataURL('image/webp', quality);
      if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= maxChars) return url;
    }
  }
  throw new Error('사진을 충분히 줄이지 못했습니다. 다른 사진을 올려 주세요.');
}

export const PHOTO_SIZE = { width: 1280, chars: 700_000 };
export const THUMB_SIZE = { width: 320, chars: 60_000 };
export const OFFER_PHOTO = { width: 1000, chars: 380_000 };
