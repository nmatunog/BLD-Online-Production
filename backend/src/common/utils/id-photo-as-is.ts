import sharp from 'sharp';

/** Upload cap for "replace photo as-is" only. The default pipeline keeps its 6 MB / 2.5 MB limits. */
export const ID_PHOTO_AS_IS_MAX_BYTES = 8 * 1024 * 1024;

export const ID_PHOTO_AS_IS_TOO_LARGE_MESSAGE = 'Photo is too large (max 8 MB).';
export const ID_PHOTO_AS_IS_TYPE_MESSAGE = 'Photo must be a JPEG, PNG, or WebP image.';
export const ID_PHOTO_AS_IS_UNREADABLE_MESSAGE =
  'Could not read this image. It may be damaged or incomplete — export it again and retry.';

export class IdPhotoAsIsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdPhotoAsIsError';
  }
}

export type IdPhotoSourceFormat = 'jpeg' | 'png' | 'webp';

export type AsIsPhotoResult = {
  buffer: Buffer;
  contentType: 'image/jpeg' | 'image/png';
  sourceFormat: IdPhotoSourceFormat;
  width: number;
  height: number;
  /** False when the original bytes are stored untouched (JPEG/PNG with no metadata or rotation). */
  reencoded: boolean;
};

/** Identify the image by its leading bytes, not by the client-sent mimetype. */
export function sniffIdPhotoFormat(buffer: Buffer): IdPhotoSourceFormat | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

/** Orientation tags other than 1 (normal) need the pixels rotated. */
function needsRotation(orientation: number | undefined): boolean {
  return orientation !== undefined && orientation !== 1;
}

function carriesMetadata(meta: sharp.Metadata): boolean {
  return Boolean(meta.exif || meta.icc || meta.xmp || meta.iptc || meta.comments?.length);
}

/**
 * Prepare an already-edited ID photo for storage WITHOUT changing how it looks:
 * no resize, crop, letterbox, brightness/contrast, or background removal.
 *
 * - Apply EXIF orientation and strip metadata (sharp's default output; never withMetadata()).
 *   An embedded colour profile is converted to sRGB by sharp, so colours stay the same.
 * - A JPEG or PNG with nothing to strip and no rotation is stored byte-for-byte.
 * - Otherwise PNG stays PNG (lossless re-encode) and JPEG is re-encoded at q95 (baseline, 4:4:4).
 * - WebP becomes JPEG q95 (flattened on white if it has transparency).
 */
export async function prepareAsIsIdPhoto(input: Buffer): Promise<AsIsPhotoResult> {
  if (!input?.length) {
    throw new IdPhotoAsIsError('Photo file is empty');
  }
  if (input.length > ID_PHOTO_AS_IS_MAX_BYTES) {
    throw new IdPhotoAsIsError(ID_PHOTO_AS_IS_TOO_LARGE_MESSAGE);
  }
  const sourceFormat = sniffIdPhotoFormat(input);
  if (!sourceFormat) {
    throw new IdPhotoAsIsError(ID_PHOTO_AS_IS_TYPE_MESSAGE);
  }

  let meta: sharp.Metadata;
  try {
    meta = await sharp(input, { failOn: 'truncated' }).metadata();
    // Force a full decode so truncated / corrupt data is caught here, not after upload.
    await sharp(input, { failOn: 'truncated' }).raw().toBuffer({ resolveWithObject: false });
  } catch {
    throw new IdPhotoAsIsError(ID_PHOTO_AS_IS_UNREADABLE_MESSAGE);
  }
  if (meta.format !== sourceFormat || !meta.width || !meta.height) {
    throw new IdPhotoAsIsError(ID_PHOTO_AS_IS_UNREADABLE_MESSAGE);
  }

  const rotate = needsRotation(meta.orientation);
  // EXIF orientations 5–8 swap width and height.
  const swapped = rotate && (meta.orientation ?? 1) >= 5;
  const width = swapped ? meta.height : meta.width;
  const height = swapped ? meta.width : meta.height;

  if (sourceFormat !== 'webp' && !rotate && !carriesMetadata(meta)) {
    const contentType = sourceFormat === 'png' ? 'image/png' : 'image/jpeg';
    return { buffer: input, contentType, sourceFormat, width, height, reencoded: false };
  }

  const pipeline = sharp(input, { failOn: 'truncated' }).rotate();
  try {
    if (sourceFormat === 'png') {
      const buffer = await pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
      return { buffer, contentType: 'image/png', sourceFormat, width, height, reencoded: true };
    }
    const flattened = sourceFormat === 'webp' && meta.hasAlpha ? pipeline.flatten({ background: '#ffffff' }) : pipeline;
    const buffer = await flattened
      .jpeg({ quality: 95, mozjpeg: true, progressive: false, chromaSubsampling: '4:4:4' })
      .toBuffer();
    return { buffer, contentType: 'image/jpeg', sourceFormat, width, height, reencoded: true };
  } catch {
    throw new IdPhotoAsIsError(ID_PHOTO_AS_IS_UNREADABLE_MESSAGE);
  }
}
