/** Pairing stickers (FR-OPS-1): one 40 × 40 mm page per device with the pairing QR code, the id and the claim code. */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { pairingUrl, type DeviceCredentials } from '../src/services/provisioning';

const MM = 72 / 25.4;
export const STICKER_MM = 40;
const QR_MM = 27;
/** white space above the QR code: at least 4 modules (the QR quiet zone) */
const MARGIN_MM = 4;

/** One PDF, one page per sticker, ready for a label printer. */
export async function stickerPdf(devices: readonly Pick<DeviceCredentials, 'deviceId' | 'claimCode'>[], publicUrl: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('YaJai pairing stickers');
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const size = STICKER_MM * MM;
  for (const d of devices) {
    const page = pdf.addPage([size, size]);
    const qr = QRCode.create(pairingUrl(publicUrl, d), { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const cell = (QR_MM * MM) / n;
    const left = (size - QR_MM * MM) / 2;
    const top = size - MARGIN_MM * MM;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) page.drawRectangle({ x: left + c * cell, y: top - (r + 1) * cell, width: cell, height: cell, color: rgb(0, 0, 0) });
      }
    }
    const text = `${d.deviceId}   ${d.claimCode}`;
    const fontSize = 8;
    page.drawText(text, { x: (size - font.widthOfTextAtSize(text, fontSize)) / 2, y: 3 * MM, size: fontSize, font });
  }
  return pdf.save();
}
