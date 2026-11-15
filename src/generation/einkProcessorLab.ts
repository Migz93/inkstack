import { PNG } from 'pngjs';

/**
 * E-Ink Image Processor using LAB color space and serpentine Floyd-Steinberg dithering
 *
 * This implementation is based on the proven algorithm from E-Ink-Picture-Processor
 * that produces excellent results for 6-color e-ink displays.
 *
 * Key features:
 * - LAB color space for perceptual color matching
 * - Serpentine (bidirectional) Floyd-Steinberg dithering
 * - Device-specific tuning (luminance compression, chroma scaling)
 * - Black/white thresholds to preserve pure blacks and whites
 */

// Hardcoded 6-color palette for Spectra 6 e-ink displays
// [Black, White, Red, Green, Blue, Yellow]
const PALETTE: Array<[number, number, number]> = [
  [0, 0, 0],       // Black
  [255, 255, 255], // White
  [255, 0, 0],     // Red
  [0, 255, 0],     // Green
  [0, 0, 255],     // Blue
  [255, 255, 0],   // Yellow
];

// Device-specific tuning parameters
const DEVICE_L_MIN = 15;
const DEVICE_L_MAX = 92;
const CHROMA_SCALE = 0.65;

// Black/white thresholds (luminance values)
const T_BLACK = -1;
const T_WHITE = 256;

// Composite background color (white)
const BG_COLOR: [number, number, number] = [255, 255, 255];

// sRGB gamma correction
const GAMMA_TH = 0.04045;

/**
 * Convert sRGB 8-bit value to linear RGB (0-1 range)
 */
function srgb8ToLinear01(u8: number): number {
  const c = u8 / 255;
  return c <= GAMMA_TH ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Linear RGB to XYZ color space (D65 illuminant)
 */
const M = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.0721750],
  [0.0193339, 0.1191920, 0.9503041],
];

function linearRgbToXyz(r: number, g: number, b: number): [number, number, number] {
  const X = M[0][0] * r + M[0][1] * g + M[0][2] * b;
  const Y = M[1][0] * r + M[1][1] * g + M[1][2] * b;
  const Z = M[2][0] * r + M[2][1] * g + M[2][2] * b;
  return [X, Y, Z];
}

/**
 * XYZ to LAB color space (D65 white point)
 */
const Xn = 0.95047;
const Yn = 1.00000;
const Zn = 1.08883;
const EPS = 0.008856;
const KAPPA = 903.3;

function fForLab(t: number): number {
  return t > EPS ? Math.pow(t, 1 / 3) : (KAPPA * t + 16) / 116;
}

function xyzToLab(X: number, Y: number, Z: number): [number, number, number] {
  const fx = fForLab(X / Xn);
  const fy = fForLab(Y / Yn);
  const fz = fForLab(Z / Zn);
  const L = Math.max(0, 116 * fy - 16);
  const a = 500 * (fx - fy);
  const b = 200 * (fy - fz);
  return [L, a, b];
}

/**
 * Convert sRGB 8-bit values to LAB color space
 */
function srgb8ToLab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgb8ToLinear01(r8);
  const g = srgb8ToLinear01(g8);
  const b = srgb8ToLinear01(b8);
  const [X, Y, Z] = linearRgbToXyz(r, g, b);
  return xyzToLab(X, Y, Z);
}

/**
 * Composite alpha channel onto background color
 */
function compositeAlpha(
  r: number,
  g: number,
  b: number,
  a: number,
  bgR: number,
  bgG: number,
  bgB: number
): [number, number, number] {
  const alpha = a / 255;
  const invAlpha = 1 - alpha;
  return [
    Math.round(r * alpha + bgR * invAlpha),
    Math.round(g * alpha + bgG * invAlpha),
    Math.round(b * alpha + bgB * invAlpha),
  ];
}

/**
 * Clamp value to 0-255 range
 */
function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Precompute palette in LAB color space with device-specific tuning
 */
interface PaletteCache {
  srgb: Uint8Array; // RGB values (3 * paletteLength)
  lab: Float32Array; // LAB values with device tuning (3 * paletteLength)
  blackIdx: number;
  whiteIdx: number;
}

function buildPaletteCache(): PaletteCache {
  const palLen = PALETTE.length;
  const srgb = new Uint8Array(palLen * 3);
  const lab = new Float32Array(palLen * 3);
  let blackIdx = -1;
  let whiteIdx = -1;

  for (let i = 0; i < palLen; i++) {
    const r = Math.max(0, Math.min(255, PALETTE[i][0]));
    const g = Math.max(0, Math.min(255, PALETTE[i][1]));
    const b = Math.max(0, Math.min(255, PALETTE[i][2]));

    srgb[i * 3 + 0] = r;
    srgb[i * 3 + 1] = g;
    srgb[i * 3 + 2] = b;

    const labColor = srgb8ToLab(r, g, b);

    // Apply device-specific tuning
    lab[i * 3 + 0] = DEVICE_L_MIN + (labColor[0] / 100) * (DEVICE_L_MAX - DEVICE_L_MIN);
    lab[i * 3 + 1] = labColor[1] * CHROMA_SCALE;
    lab[i * 3 + 2] = labColor[2] * CHROMA_SCALE;

    // Track black and white indices
    if (r === 0 && g === 0 && b === 0) blackIdx = i;
    if (r === 255 && g === 255 && b === 255) whiteIdx = i;
  }

  return { srgb, lab, blackIdx, whiteIdx };
}

/**
 * Find nearest palette color using LAB distance metric
 */
function nearestIndexMetric(
  r: number,
  g: number,
  b: number,
  paletteCache: PaletteCache
): number {
  const { lab: palLAB, blackIdx, whiteIdx } = paletteCache;
  const palLen = PALETTE.length;

  // Check black/white thresholds first
  if ((T_BLACK >= 0 && blackIdx !== -1) || (T_WHITE <= 255 && whiteIdx !== -1)) {
    const Yl = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (T_BLACK >= 0 && blackIdx !== -1 && Yl <= T_BLACK) return blackIdx;
    if (T_WHITE <= 255 && whiteIdx !== -1 && Yl >= T_WHITE) return whiteIdx;
  }

  // Convert to LAB with device tuning
  const labColor = srgb8ToLab(r, g, b);
  const Lp = DEVICE_L_MIN + (labColor[0] / 100) * (DEVICE_L_MAX - DEVICE_L_MIN);
  const ap = labColor[1] * CHROMA_SCALE;
  const bp = labColor[2] * CHROMA_SCALE;

  // Find nearest palette color
  let best = 0;
  let bestD = Infinity;

  for (let i = 0; i < palLen; i++) {
    const dL = Lp - palLAB[i * 3 + 0];
    const dA = ap - palLAB[i * 3 + 1];
    const dB = bp - palLAB[i * 3 + 2];
    const d = dL * dL + dA * dA + dB * dB;

    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }

  return best;
}

/**
 * Apply serpentine Floyd-Steinberg dithering
 */
function floydSteinbergDither(imageData: PNG, paletteCache: PaletteCache): void {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  // Working buffer for error diffusion (float precision)
  const f = new Float32Array(w * h * 3);

  // Copy image data to float buffer
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const di = (y * w + x) * 4;
      const fi = (y * w + x) * 3;
      f[fi + 0] = data[di + 0];
      f[fi + 1] = data[di + 1];
      f[fi + 2] = data[di + 2];
    }
  }

  // Serpentine dithering (alternating direction per row)
  for (let y = 0; y < h; y++) {
    const leftToRight = (y % 2) === 0;
    const xStart = leftToRight ? 0 : w - 1;
    const xEnd = leftToRight ? w : -1;
    const xStep = leftToRight ? 1 : -1;

    for (let x = xStart; x !== xEnd; x += xStep) {
      const fi = (y * w + x) * 3;
      const di = (y * w + x) * 4;

      const oldR = clamp255(f[fi + 0]);
      const oldG = clamp255(f[fi + 1]);
      const oldB = clamp255(f[fi + 2]);

      // Find nearest palette color
      const idx = nearestIndexMetric(oldR, oldG, oldB, paletteCache);
      const nr = paletteCache.srgb[idx * 3 + 0];
      const ng = paletteCache.srgb[idx * 3 + 1];
      const nb = paletteCache.srgb[idx * 3 + 2];

      // Calculate error
      const errR = oldR - nr;
      const errG = oldG - ng;
      const errB = oldB - nb;

      // Write quantized color to output
      data[di + 0] = nr;
      data[di + 1] = ng;
      data[di + 2] = nb;
      data[di + 3] = 255;

      // Diffuse error to neighboring pixels
      function add(ix: number, iy: number, fr: number): void {
        if (ix >= 0 && ix < w && iy >= 0 && iy < h) {
          const j = (iy * w + ix) * 3;
          f[j + 0] = clamp255(f[j + 0] + errR * fr);
          f[j + 1] = clamp255(f[j + 1] + errG * fr);
          f[j + 2] = clamp255(f[j + 2] + errB * fr);
        }
      }

      if (leftToRight) {
        // Left-to-right: standard Floyd-Steinberg pattern
        add(x + 1, y, 7 / 16);
        add(x - 1, y + 1, 3 / 16);
        add(x, y + 1, 5 / 16);
        add(x + 1, y + 1, 1 / 16);
      } else {
        // Right-to-left: mirrored pattern
        add(x - 1, y, 7 / 16);
        add(x + 1, y + 1, 3 / 16);
        add(x, y + 1, 5 / 16);
        add(x - 1, y + 1, 1 / 16);
      }
    }
  }
}

/**
 * Process PNG image for e-ink display
 *
 * @param imageBuffer - Input PNG buffer
 * @returns Processed PNG buffer with 6-color palette and dithering applied
 */
export async function processEinkImage(imageBuffer: Buffer): Promise<Buffer> {
  // Parse PNG
  const png = PNG.sync.read(imageBuffer);
  const { width, height, data } = png;

  // Step 1: Composite alpha onto white background
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];
      const a = data[idx + 3];

      // Composite alpha if not fully opaque
      if (a < 255) {
        [r, g, b] = compositeAlpha(r, g, b, a, BG_COLOR[0], BG_COLOR[1], BG_COLOR[2]);
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
  }

  // Step 2: Build palette cache
  const paletteCache = buildPaletteCache();

  // Step 3: Apply serpentine Floyd-Steinberg dithering
  floydSteinbergDither(png, paletteCache);

  // Step 4: Encode and return
  return PNG.sync.write(png);
}
