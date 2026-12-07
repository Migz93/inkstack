import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { imageSize } from 'image-size';
import { PNG } from 'pngjs';
import { openAiImageSizes, type AiConnection } from '../types/aiImages.js';
import type { ImageData, PhotoSelectionRequest } from '../types.js';

const maxOutputBytes = 12 * 1024 * 1024;
const maxReferenceBytes = 32 * 1024 * 1024;
const referenceOversize = 'Reference image exceeds the supported size';

export class ImageRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

async function referenceBytes(photo: ImageData, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if ('imageLocalPath' in photo) {
    const file = await open(photo.imageLocalPath, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile()) return;
      if (info.size > maxReferenceBytes) throw new ImageRequestError(referenceOversize);
      const { size } = info;
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(bytes, offset, size - offset, offset);
        if (!bytesRead) throw new ImageRequestError('Reference image changed while being read');
        offset += bytesRead;
      }
      return bytes;
    } finally {
      await file.close();
    }
  }
  const separator = photo.imageDataUrl.indexOf(',');
  if (separator < 0) return;
  if (photo.imageDataUrl.length - separator - 1 > Math.ceil(maxReferenceBytes / 3) * 4) {
    throw new ImageRequestError(referenceOversize);
  }
  return Buffer.from(photo.imageDataUrl.slice(separator + 1), 'base64');
}

export async function prepareReference(photo: ImageData, signal?: AbortSignal): Promise<Blob> {
  const bytes = await referenceBytes(photo, signal);
  if (!bytes?.length) throw new ImageRequestError('The reference image is empty or unavailable');
  if (bytes.length > maxReferenceBytes) throw new ImageRequestError(referenceOversize);
  const { type } = imageSize(bytes);
  if (type !== 'png' && type !== 'jpg' && type !== 'webp') {
    throw new ImageRequestError('OpenAI photo remix requires a PNG, JPEG or WebP reference');
  }
  return new Blob([new Uint8Array(bytes)], { type: type === 'jpg' ? 'image/jpeg' : 'image/' + type });
}

function validatePng(png: Buffer) {
  const { type, width, height } = imageSize(png);
  if (type !== 'png' || !width || !height || width > 3840 || height > 3840 || width * height > 8_294_400) return false;
  if (png.length < 33 || png.readUInt32BE(8) !== 13 || png.toString('latin1', 12, 16) !== 'IHDR') return false;
  const interlaced = png[28] === 1;
  const compressed: Buffer[] = [];
  let hasData = false;
  let complete = false;
  for (let start = 33; start + 12 <= png.length;) {
    const length = png.readUInt32BE(start);
    const end = start + 8 + length;
    if (end + 4 > png.length) return false;
    const chunk = png.toString('latin1', start + 4, start + 8);
    if (chunk === 'IHDR') return false;
    if (chunk === 'IDAT') {
      hasData = true;
      if (interlaced) compressed.push(png.subarray(start + 8, end));
    }
    if (chunk === 'IEND') {
      complete = length === 0 && end + 4 === png.length;
      break;
    }
    start = end + 4;
  }
  if (!hasData || !complete) return false;
  // pngjs bounds normal scanlines, but its interlaced decoder inflates without a cap.
  if (interlaced) inflateSync(Buffer.concat(compressed), { maxOutputLength: width * height * 8 + height * 7 });
  PNG.sync.read(png);
  return true;
}

interface ImageRequest {
  connection: Pick<AiConnection, 'model' | 'quality'>;
  apiKey: string;
  prompt: string;
  orientation: PhotoSelectionRequest['orientation'];
  reference?: Blob;
  signal: AbortSignal;
}

export async function requestOpenAiImage({ connection, apiKey, prompt, orientation, reference, signal }: ImageRequest) {
  const fields = { model: connection.model, quality: connection.quality, size: openAiImageSizes[orientation],
    prompt, n: '1', output_format: 'png' };
  const headers: Record<string, string> = { Authorization: 'Bearer ' + apiKey };
  let body: BodyInit;
  if (reference) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const extension = reference.type === 'image/jpeg' ? 'jpg' : reference.type.slice('image/'.length);
    form.append('image[]', reference, 'reference.' + extension);
    body = form;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ ...fields, n: 1 });
  }
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/images/' + (reference ? 'edits' : 'generations'), {
      method: 'POST', headers, body, redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    });
  } catch {
    throw new ImageRequestError('Could not complete the OpenAI image request');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ImageRequestError('OpenAI image request failed (HTTP ' + response.status + ')', response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ImageRequestError('OpenAI returned no image');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read().catch(() => {
        throw new ImageRequestError('The OpenAI image response stream was interrupted');
      });
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > Math.ceil(maxOutputBytes * 4 / 3) + 64 * 1024) {
        await reader.cancel();
        throw new ImageRequestError('OpenAI returned an image larger than the supported size');
      }
      chunks.push(chunk.value);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const encoded = result?.data?.[0]?.b64_json;
    if (typeof encoded === 'string') {
      const png = Buffer.from(encoded, 'base64');
      if (png.length <= maxOutputBytes && validatePng(png)) return { png, usage: result.usage as unknown };
    }
  } catch (error) {
    if (error instanceof ImageRequestError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new ImageRequestError('OpenAI did not return a supported PNG image');
}
