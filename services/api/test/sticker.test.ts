import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { STICKER_MM, stickerPdf } from '../scripts/sticker';

describe('pairing stickers (FR-OPS-1)', () => {
  it('makes one 40 × 40 mm page per device', async () => {
    const bytes = await stickerPdf([{ deviceId: 'YJ-7Q3K', claimCode: 'ABC234' }, { deviceId: 'YJ-8R4M', claimCode: 'XYZ789' }], 'https://yajai.example');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeCloseTo((STICKER_MM * 72) / 25.4, 3);
    expect(height).toBeCloseTo(width, 6);
  });
});
