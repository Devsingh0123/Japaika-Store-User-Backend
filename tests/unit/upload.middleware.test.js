import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasValidImageSignature } from '../../middlewares/upload.middleware.js';
import {
  ALLOWED_CLOUDINARY_PREFIX,
  CLOUDINARY_FOLDERS,
  isSafeJapaikaEcomPublicId,
  uploadReviewImageBuffer,
  deleteImageByPublicId,
} from '../../services/media.service.js';

describe('upload.middleware & media.service unit tests', () => {
  it('validates JPEG, PNG, WebP, and AVIF binary signatures and rejects spoofed files', () => {
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const validWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(4)]);
    const validAvif = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavif'), Buffer.alloc(4)]);

    assert.equal(hasValidImageSignature(validJpeg), true);
    assert.equal(hasValidImageSignature(validPng), true);
    assert.equal(hasValidImageSignature(validWebp), true);
    assert.equal(hasValidImageSignature(validAvif), true);

    assert.equal(hasValidImageSignature(Buffer.from('<html><script>alert(1)</script></html>')), false);
    assert.equal(hasValidImageSignature(Buffer.from('%PDF-1.7\n1 0 obj')), false);
    assert.equal(hasValidImageSignature(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(4)])), false);
    assert.equal(hasValidImageSignature(Buffer.from([0xff, 0xd8, 0xff])), false);
    assert.equal(hasValidImageSignature(null), false);
  });

  it('enforces japaika-ecom/ namespace isolation and config guards in media.service', async () => {
    assert.equal(ALLOWED_CLOUDINARY_PREFIX, 'japaika-ecom/');
    assert.equal(CLOUDINARY_FOLDERS.REVIEWS, 'japaika-ecom/reviews');

    assert.equal(isSafeJapaikaEcomPublicId('japaika-ecom/reviews/photo-1'), true);
    assert.equal(isSafeJapaikaEcomPublicId('legacy-site/photo-1'), false);
    assert.equal(isSafeJapaikaEcomPublicId('../japaika-ecom/reviews/photo-1'), false);
    assert.equal(isSafeJapaikaEcomPublicId(''), false);
    assert.equal(isSafeJapaikaEcomPublicId(null), false);

    const protectedResult = await deleteImageByPublicId('legacy-site/hero-banner');
    assert.deepEqual(protectedResult, { deleted: false, reason: 'PROTECTED_EXTERNAL_ASSET' });

    const emptyResult = await deleteImageByPublicId('');
    assert.deepEqual(emptyResult, { deleted: false, reason: 'EMPTY_PUBLIC_ID' });

    await assert.rejects(
      () => uploadReviewImageBuffer(Buffer.alloc(0)),
      (err) => err.statusCode === 400 && err.code === 'INVALID_IMAGE_FILE'
    );

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    await assert.rejects(
      () => uploadReviewImageBuffer(pngBuf, { folder: 'other-folder/reviews' }),
      (err) => err.statusCode === 500 && err.code === 'INVALID_UPLOAD_FOLDER'
    );

    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
    const prevKey = process.env.CLOUDINARY_API_KEY;
    const prevSecret = process.env.CLOUDINARY_API_SECRET;
    try {
      process.env.CLOUDINARY_CLOUD_NAME = '';
      process.env.CLOUDINARY_API_KEY = '';
      process.env.CLOUDINARY_API_SECRET = '';
      await assert.rejects(
        () => uploadReviewImageBuffer(pngBuf),
        (err) => err.statusCode === 503 && err.code === 'MEDIA_STORAGE_NOT_CONFIGURED'
      );
    } finally {
      process.env.CLOUDINARY_CLOUD_NAME = prevCloud ?? '';
      process.env.CLOUDINARY_API_KEY = prevKey ?? '';
      process.env.CLOUDINARY_API_SECRET = prevSecret ?? '';
    }
  });
});
