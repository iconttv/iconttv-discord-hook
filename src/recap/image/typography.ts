import { accessSync, constants } from 'node:fs';
import { resolve } from 'node:path';
import { renderAsync } from '@resvg/resvg-js';
import type { ResvgRenderOptions } from '@resvg/resvg-js';
import sharp from 'sharp';

// Native resvg reads OTFs directly from these absolute paths, not via CSS or Fontconfig.
// Both the source tree and the compiled distribution have the same module-relative layout.
const fontFiles = ['Medium', 'Bold', 'ExtraBold'].map(face =>
  resolve(__dirname, '../fonts', `Pretendard-${face}.otf`));
const options: ResvgRenderOptions = {
  font: { loadSystemFonts: false, fontFiles, defaultFontFamily: 'Pretendard' },
  languages: ['ko', 'en'],
};
let checkedFiles = false;

/** A single shaped run for each label or figure, including its unit. y is the alphabetic baseline. */
export function recapText(value: string, x: number, baseline: number, size: number,
  weight: 500 | 700 | 800, fill: string, { anchor = 'start', maxWidth }: { anchor?: 'start' | 'middle'; maxWidth?: number } = {}): string {
  if (!value) return '';
  const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attrs = `font-family="Pretendard" font-weight="${weight}" font-size="${size}" letter-spacing="${-0.03 * size}" text-anchor="${anchor}" fill="${fill}"`;
  if (maxWidth == null) return `<text x="${x}" y="${baseline}" ${attrs}>${escaped}</text>`;
  const offset = anchor === 'middle' ? maxWidth / 2 : 0;
  // A local viewport clips horizontal overflow without changing size, baseline or tracking.
  return `<svg x="${x - offset}" y="${baseline - size * 1.5}" width="${maxWidth}" height="${size * 2}" overflow="hidden"><text x="${offset}" y="${size * 1.5}" ${attrs}>${escaped}</text></svg>`;
}

export async function renderRecapSvg(svg: string): Promise<Buffer> {
  // Report deployment errors instead of accepting blank glyphs from a missing font file.
  if (!checkedFiles) {
    for (const file of fontFiles) accessSync(file, constants.R_OK);
    checkedFiles = true;
  }
  const raster = await renderAsync(svg, options);
  // resvg paints opaque artwork into RGBA pixels. Sharp only encodes the RGB PNG;
  // it never receives SVG, text or fonts and cannot substitute a system face.
  return sharp(raster.pixels, { raw: { width: raster.width, height: raster.height, channels: 4 } })
    .removeAlpha().png({ compressionLevel: 9 }).toBuffer();
}
