import type { CSSProperties } from 'react';
import { displayBox } from './pdfText';

export type PageCrop = [number, number, number, number];
export const FULL_PAGE: PageCrop = [0, 0, 1, 1];
export function validCrop(value: unknown): value is PageCrop {
  return Array.isArray(value) && value.length === 4 && value.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)
    && value[2] - value[0] >= .05 && value[3] - value[1] >= .05;
}
export function cropBox(crop: PageCrop | null | undefined, rotation: number): PageCrop {
  return displayBox(crop ?? FULL_PAGE, rotation);
}
export function pageFrame(width: number, height: number, scale: number, box: PageCrop) {
  const w = width * scale, h = height * scale;
  return {
    frame: { width: w * (box[2] - box[0]), height: h * (box[3] - box[1]), overflow: box.every((n, i) => n === FULL_PAGE[i]) ? 'visible' : 'hidden' } as CSSProperties,
    content: { position: 'absolute', width: w, height: h, left: -box[0] * w, top: -box[1] * h } as CSSProperties,
  };
}
