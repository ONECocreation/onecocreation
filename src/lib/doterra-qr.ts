import { encode } from "uqr";

/**
 * The doTERRA pop-up's scan code, drawn from the link itself (uqr, MIT,
 * zero dependencies). The code is computed from whatever link the pop-up
 * opens, so the scan code and the "Open the doTERRA site" button can never
 * disagree.
 *
 * Returns one SVG path (a unit square per dark module) and the viewBox size
 * in modules, quiet zone included. The 4-module quiet zone is the QR spec's
 * own margin; error correction M survives a phone camera on a screen.
 */
export const QR_QUIET_ZONE = 4;

export interface QrDrawing {
  /** modules per side, quiet zone included (the viewBox is 0 0 size size) */
  size: number;
  /** the dark modules as one path, one 1x1 square each */
  path: string;
}

export function qrDrawing(text: string): QrDrawing {
  const { data, size } = encode(text, { ecc: "M", border: QR_QUIET_ZONE });
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y][x]) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return { size, path };
}
