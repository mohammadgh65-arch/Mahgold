'use strict';

const crypto = require('node:crypto');

const DEFAULT_LIMITS = Object.freeze({
  maxBytes: 8 * 1024 * 1024,
  maxWidth: 6000,
  maxHeight: 6000,
  maxPixels: 24_000_000
});

const FORMATS = Object.freeze({
  jpeg: { mime: 'image/jpeg', extension: 'jpg' },
  png: { mime: 'image/png', extension: 'png' },
  webp: { mime: 'image/webp', extension: 'webp' }
});

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function readUInt24LE(buffer, offset) {
  return buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16);
}

function jpegDimensions(buffer) {
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    while (offset < buffer.length && buffer[offset] === 0xff) offset++;
    if (offset >= buffer.length) return null;
    const marker = buffer[offset++];
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buffer.length) return null;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) return null;
    const isSof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
    if (isSof) {
      if (length < 7) return null;
      return { width: buffer.readUInt16BE(offset + 5), height: buffer.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  return null;
}

function webpDimensions(buffer) {
  if (buffer.length < 30) return null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (size > buffer.length - start) return null;
    if (type === 'VP8X' && size >= 10) {
      return { width: readUInt24LE(buffer, start + 4) + 1, height: readUInt24LE(buffer, start + 7) + 1 };
    }
    if (type === 'VP8 ' && size >= 10 &&
        buffer[start + 3] === 0x9d && buffer[start + 4] === 0x01 && buffer[start + 5] === 0x2a) {
      return { width: buffer.readUInt16LE(start + 6) & 0x3fff, height: buffer.readUInt16LE(start + 8) & 0x3fff };
    }
    if (type === 'VP8L' && size >= 5 && buffer[start] === 0x2f) {
      const b1 = buffer[start + 1], b2 = buffer[start + 2], b3 = buffer[start + 3], b4 = buffer[start + 4];
      return {
        width: 1 + (((b2 & 0x3f) << 8) | b1),
        height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
      };
    }
    offset = start + size + (size % 2);
  }
  return null;
}

function detectImage(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    if (buffer.length < 24 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
    return {
      format: 'png',
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20)
    };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    const dimensions = jpegDimensions(buffer);
    return dimensions ? { format: 'jpeg', ...dimensions } : null;
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP') {
    const dimensions = webpDimensions(buffer);
    return dimensions ? { format: 'webp', ...dimensions } : null;
  }
  return null;
}

function validateImageBuffer(input, limits = {}) {
  const policy = { ...DEFAULT_LIMITS, ...limits };
  if (!Buffer.isBuffer(input)) fail('invalid_image_payload');
  if (input.length === 0) fail('empty_image');
  if (input.length > policy.maxBytes) fail('image_too_large');

  const detected = detectImage(input);
  if (!detected || !FORMATS[detected.format]) fail('unsupported_or_malformed_image');
  const { width, height } = detected;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    fail('invalid_image_dimensions');
  }
  if (width > policy.maxWidth || height > policy.maxHeight ||
      width * height > policy.maxPixels) fail('image_dimensions_exceeded');

  return Object.freeze({
    format: detected.format,
    mimeType: FORMATS[detected.format].mime,
    extension: FORMATS[detected.format].extension,
    width,
    height,
    bytes: input.length
  });
}

function createMediaObjectKey(format) {
  const metadata = FORMATS[format];
  if (!metadata) fail('unsupported_image_format');
  return crypto.randomUUID() + '.' + metadata.extension;
}

function assertMediaStorageDirectory(value) {
  if (typeof value !== 'string' || value.trim() === '') fail('media_storage_dir_required');
  return value;
}


async function persistImageStream(source, options = {}) {
  const fs = require('node:fs');
  const fsp = require('node:fs/promises');
  const path = require('node:path');
  const { Transform } = require('node:stream');
  const { pipeline } = require('node:stream/promises');
  const storageDir = assertMediaStorageDirectory(options.storageDir);
  if (typeof options.webRoot !== 'string' || options.webRoot.trim() === '') fail('media_web_root_required');
  if (!path.isAbsolute(storageDir) || !path.isAbsolute(options.webRoot)) fail('media_paths_must_be_absolute');
  const resolvedRoot = path.resolve(options.webRoot), resolvedStorage = path.resolve(storageDir);
  const isInside = (root, candidate) => {
    const rel = path.relative(root, candidate);
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
  };
  if (isInside(resolvedRoot, resolvedStorage)) fail('media_storage_must_be_outside_web_root');
  await fsp.mkdir(resolvedStorage, { recursive: true, mode: 0o700 });
  const stat = await fsp.lstat(resolvedStorage);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('media_storage_directory_invalid');
  const realStorage = await fsp.realpath(resolvedStorage);
  const realRoot = await fsp.realpath(resolvedRoot).catch(error => {
    if (error.code === 'ENOENT') return resolvedRoot;
    throw error;
  });
  if (isInside(realRoot, realStorage)) fail('media_storage_must_be_outside_web_root');
  if (!source || typeof source.pipe !== 'function') fail('invalid_image_stream');
  const policy = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
  const tempPath = path.join(realStorage, '.' + crypto.randomUUID() + '.uploading');
  let byteCount = 0;
  const chunks = [];
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      byteCount += part.length;
      if (byteCount > policy.maxBytes) {
        const error = new Error('image_too_large'); error.code = 'image_too_large';
        callback(error); return;
      }
      chunks.push(part); callback(null, part);
    }
  });
  try {
    await pipeline(source, limiter, fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 }));
    const metadata = validateImageBuffer(Buffer.concat(chunks, byteCount), policy);
    const key = createMediaObjectKey(metadata.format);
    const finalPath = path.join(realStorage, key);
    await fsp.link(tempPath, finalPath);
    await fsp.unlink(tempPath);
    return Object.freeze({ key, metadata, path: finalPath });
  } catch (error) {
    await fsp.unlink(tempPath).catch(() => {});
    throw error;
  }
}

module.exports = {
  DEFAULT_LIMITS,
  validateImageBuffer,
  createMediaObjectKey,
  assertMediaStorageDirectory,
  persistImageStream
};
