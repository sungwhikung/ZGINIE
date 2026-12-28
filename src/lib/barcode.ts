interface Detector {
  detect(image: ImageBitmap): Promise<{ rawValue: string }[]>;
}
type DetectorClass = new (options: { formats: string[] }) => Detector;

const BarcodeDetector = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/** 안드로이드 크롬처럼 바코드 읽기를 지원하는 브라우저인지 */
export const canScan = !!BarcodeDetector;

/** 책 뒤표지 사진에서 ISBN 바코드를 읽는다. */
export async function scanIsbn(file: File): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const codes = await new BarcodeDetector!({ formats: ['ean_13'] }).detect(image);
  return codes.map((c) => c.rawValue).find((v) => /^97[89]\d{10}$/.test(v)) ?? '';
}
