import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { renderAsync } from '@resvg/resvg-js';
import sharp from 'sharp';
import { recapText, renderRecapSvg } from '../../src/recap/image/typography';

test('mixed-script labels use the actual bundled Medium, Bold and ExtraBold outlines', async () => {
  const outputs: Buffer[] = [];
  for (const [weight, face] of [[500, 'Medium'], [700, 'Bold'], [800, 'ExtraBold']] as const) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="90"><rect width="800" height="90" fill="white"/>${recapText('10개 8일 1일 0.1시간 RECAP', 12, 62, 52, weight, 'black')}</svg>`;
    const rgb = await sharp(await renderRecapSvg(svg)).raw().toBuffer();
    // Render independently with a font database containing only the intended file.
    const reference = await renderAsync(svg, { font: { loadSystemFonts: false, defaultFontFamily: 'Pretendard',
      fontFiles: [resolve(__dirname, `../../src/recap/fonts/Pretendard-${face}.otf`)] } });
    const expected = await sharp(reference.asPng()).removeAlpha().raw().toBuffer();
    assert.ok(rgb.includes(0), 'nonempty ink');
    assert.deepEqual(rgb, expected, `wrong face selected for weight ${weight}`);
    outputs.push(rgb);
  }
  assert.notDeepEqual(outputs[0], outputs[1]);
  assert.notDeepEqual(outputs[1], outputs[2]);
});
