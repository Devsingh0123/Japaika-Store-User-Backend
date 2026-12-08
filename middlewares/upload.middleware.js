import multer from 'multer';
import { AppError } from '../utils/http.js';

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_REVIEW_IMAGES = 5;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

export function hasValidImageSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return false;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return true;
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }

  // AVIF / HEIF ISO Base Media File Format: .... "ftyp" ("avif" | "avis" | "mif1")
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return true;
    }
  }

  return false;
}

function formatMulterError(err) {
  if (err instanceof AppError) {
    return err;
  }

  if (err?.code === 'LIMIT_FILE_SIZE') {
    return new AppError(400, 'INVALID_IMAGE_FILE', 'Uploaded image file size must not exceed 5MB.');
  }

  if (err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE') {
    return new AppError(
      400,
      'INVALID_IMAGE_FILE',
      `A review can include at most ${MAX_REVIEW_IMAGES} images uploaded in the "images" field.`
    );
  }

  return new AppError(400, 'INVALID_IMAGE_FILE', err?.message || 'Invalid uploaded image file.');
}

function createReviewImagesUploader(maxCount = MAX_REVIEW_IMAGES) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_IMAGE_SIZE_BYTES,
      files: maxCount,
    },
    fileFilter(_req, file, cb) {
      if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
        return cb(
          new AppError(
            400,
            'INVALID_IMAGE_FILE',
            'Only JPEG, PNG, WebP, and AVIF image files are allowed.'
          )
        );
      }
      return cb(null, true);
    },
  });
}

export function uploadReviewImages(fieldName = 'images', maxCount = MAX_REVIEW_IMAGES) {
  const arrayMiddleware = createReviewImagesUploader(maxCount).array(fieldName, maxCount);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      return next();
    }

    arrayMiddleware(req, res, (err) => {
      if (err) {
        return next(formatMulterError(err));
      }

      const files = req.files || [];
      for (const file of files) {
        if (!hasValidImageSignature(file.buffer)) {
          return next(
            new AppError(
              400,
              'INVALID_IMAGE_FILE',
              'Uploaded file content does not match a valid JPEG, PNG, WebP, or AVIF image.'
            )
          );
        }
      }

      if (typeof req.body?.payload === 'string') {
        try {
          req.body = JSON.parse(req.body.payload);
        } catch {
          return next(new AppError(400, 'INVALID_JSON', 'Malformed JSON in multipart payload field.'));
        }
      } else if (typeof req.body?.images === 'string') {
        const trimmed = req.body.images.trim();
        if (!trimmed) {
          delete req.body.images;
        } else {
          try {
            req.body.images = JSON.parse(trimmed);
          } catch {
            return next(new AppError(400, 'INVALID_JSON', 'Malformed JSON in multipart images field.'));
          }
        }
      }

      return next();
    });
  };
}
