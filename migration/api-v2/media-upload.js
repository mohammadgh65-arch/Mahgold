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


async function validateImageFile(filePath, limits = {}) {
  const fs = require('node:fs/promises');
  const handle = await fs.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    const policy = { ...DEFAULT_LIMITS, ...limits };
    if (stat.size === 0) fail('empty_image');
    if (stat.size > policy.maxBytes) fail('image_too_large');
    async function read(offset, length) {
      const buffer = Buffer.alloc(length);
      const result = await handle.read(buffer, 0, length, offset);
      return result.bytesRead === length ? buffer : null;
    }
    const head = await read(0, Math.min(30, stat.size));
    if (!head) fail('unsupported_or_malformed_image');
    let detected = null;
    if (head.length >= 24 && head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
        head.toString('ascii',12,16) === 'IHDR') {
      detected = { format:'png', width:head.readUInt32BE(16), height:head.readUInt32BE(20) };
    } else if (head.length >= 2 && head[0] === 0xff && head[1] === 0xd8) {
      let offset = 2;
      while (offset + 4 <= stat.size) {
        const markerStart = await read(offset, 1);
        if (!markerStart || markerStart[0] !== 0xff) break;
        while (offset < stat.size) {
          const byte = await read(offset, 1);
          if (!byte || byte[0] !== 0xff) break;
          offset++;
        }
        const markerBuf = await read(offset, 1);
        if (!markerBuf) break;
        const marker = markerBuf[0]; offset++;
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        const lenBuf = await read(offset, 2);
        if (!lenBuf) break;
        const length = lenBuf.readUInt16BE(0);
        if (length < 2 || offset + length > stat.size) break;
        const isSof = [0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker);
        if (isSof) {
          if (length < 7) break;
          const dims = await read(offset + 3, 4);
          if (dims) detected = { format:'jpeg', height:dims.readUInt16BE(0), width:dims.readUInt16BE(2) };
          break;
        }
        offset += length;
      }
    } else if (head.length >= 12 && head.toString('ascii',0,4)==='RIFF' && head.toString('ascii',8,12)==='WEBP') {
      let offset=12;
      while (offset+8<=stat.size) {
        const chunk=await read(offset,8); if(!chunk) break;
        const type=chunk.toString('ascii',0,4), size=chunk.readUInt32LE(4), start=offset+8;
        if(size>stat.size-start) break;
        if(type==='VP8X' && size>=10) {
          const v=await read(start,10);
          if(v) detected={format:'webp',width:readUInt24LE(v,4)+1,height:readUInt24LE(v,7)+1};
          break;
        }
        if(type==='VP8 ' && size>=10) {
          const v=await read(start,10);
          if(v && v[3]===0x9d && v[4]===0x01 && v[5]===0x2a)
            detected={format:'webp',width:v.readUInt16LE(6)&0x3fff,height:v.readUInt16LE(8)&0x3fff};
          break;
        }
        if(type==='VP8L' && size>=5) {
          const v=await read(start,5);
          if(v && v[0]===0x2f) detected={format:'webp',width:1+(((v[2]&0x3f)<<8)|v[1]),height:1+(((v[4]&0x0f)<<10)|(v[3]<<2)|((v[2]&0xc0)>>6))};
          break;
        }
        offset=start+size+(size%2);
      }
    }
    if (!detected || !FORMATS[detected.format]) fail('unsupported_or_malformed_image');
    const {width,height}=detected;
    if (!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1) fail('invalid_image_dimensions');
    if(width>policy.maxWidth||height>policy.maxHeight||width*height>policy.maxPixels) fail('image_dimensions_exceeded');
    return Object.freeze({format:detected.format,mimeType:FORMATS[detected.format].mime,extension:FORMATS[detected.format].extension,width,height,bytes:stat.size});
  } finally { await handle.close(); }
}

async function persistImageStream(source, options = {}) {
  const fs = require('node:fs');
  const fsp = require('node:fs/promises');
  const path = require('node:path');
  const { Transform } = require('node:stream');
  const { pipeline } = require('node:stream/promises');
  const sharp = require('sharp');

  const storageDir = assertMediaStorageDirectory(options.storageDir);
  if (typeof options.webRoot !== 'string' || options.webRoot.trim() === '') fail('media_web_root_required');
  if (!path.isAbsolute(storageDir) || !path.isAbsolute(options.webRoot)) fail('media_paths_must_be_absolute');
  const resolvedRoot = path.resolve(options.webRoot), resolvedStorage = path.resolve(storageDir);
  const isInside = (root, candidate) => {
    const rel = path.relative(root, candidate);
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
  };
  if (isInside(resolvedRoot, resolvedStorage)) fail('media_storage_must_be_outside_web_root');
  if (isInside(resolvedStorage, resolvedRoot) || resolvedStorage === path.parse(resolvedStorage).root) fail('media_storage_directory_invalid');
  await fsp.mkdir(resolvedStorage, { recursive: true, mode: 0o700 });
  const stat = await fsp.lstat(resolvedStorage);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('media_storage_directory_invalid');
  const realStorage = await fsp.realpath(resolvedStorage);
  await fsp.chmod(realStorage, 0o700);
  const realRoot = await fsp.realpath(resolvedRoot).catch(error => {
    if (error.code === 'ENOENT') return resolvedRoot;
    throw error;
  });
  if (isInside(realRoot, realStorage)) fail('media_storage_must_be_outside_web_root');
  if (isInside(realStorage, realRoot) || realStorage === path.parse(realStorage).root) fail('media_storage_directory_invalid');
  if (!source || typeof source.pipe !== 'function') fail('invalid_image_stream');

  const policy = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
  const inputPath = path.join(realStorage, '.' + crypto.randomUUID() + '.uploading');
  const outputPath = path.join(realStorage, '.' + crypto.randomUUID() + '.normalized');
  let byteCount = 0;
  let publishedPath = null;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      byteCount += part.length;
      if (byteCount > policy.maxBytes) {
        const error = new Error('image_too_large'); error.code = 'image_too_large';
        callback(error); return;
      }
      callback(null, part);
    }
  });

  try {
    await pipeline(source, limiter, fs.createWriteStream(inputPath, { flags: 'wx', mode: 0o600 }));
    if (source.truncated) fail('image_too_large');

    // Cheap signature/dimension checks run before invoking the native decoder.
    const inputMetadata = await validateImageFile(inputPath, policy);
    let decoded;
    try {
      decoded = await sharp(inputPath, {
        failOn: 'error',
        limitInputPixels: policy.maxPixels,
        sequentialRead: true,
        animated: false
      }).metadata();
    } catch (_) {
      fail('unsupported_or_malformed_image');
    }
    const normalizedFormat = decoded.format === 'jpg' ? 'jpeg' : decoded.format;
    if (normalizedFormat !== inputMetadata.format ||
        !Number.isSafeInteger(decoded.width) || !Number.isSafeInteger(decoded.height) ||
        decoded.width < 1 || decoded.height < 1 ||
        decoded.width > policy.maxWidth || decoded.height > policy.maxHeight ||
        decoded.width * decoded.height > policy.maxPixels ||
        (decoded.pages || 1) !== 1) {
      fail('unsupported_or_malformed_image');
    }

    // Decode and re-encode every accepted upload. Sharp strips EXIF/XMP/IPTC
    // metadata unless withMetadata() is explicitly requested (it is not).
    // Every stored object is a single-frame WebP derivative, never the source.
    try {
      await sharp(inputPath, {
        failOn: 'error',
        limitInputPixels: policy.maxPixels,
        sequentialRead: true,
        animated: false
      })
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: 'inside',
          withoutEnlargement: true,
          fastShrinkOnLoad: true
        })
        .webp({ quality: 82, effort: 4, smartSubsample: true })
        .toFile(outputPath);
    } catch (_) {
      fail('image_reencode_failed');
    }

    const outputStat = await fsp.stat(outputPath);
    if (!outputStat.isFile() || outputStat.size < 1 || outputStat.size > policy.maxBytes) {
      fail(outputStat.size > policy.maxBytes ? 'image_output_too_large' : 'image_reencode_failed');
    }
    let finalMetadata;
    try {
      finalMetadata = await sharp(outputPath, {
        failOn: 'error',
        limitInputPixels: policy.maxPixels
      }).metadata();
    } catch (_) {
      fail('image_reencode_failed');
    }
    if (finalMetadata.format !== 'webp' || (finalMetadata.pages || 1) !== 1 ||
        !Number.isSafeInteger(finalMetadata.width) || !Number.isSafeInteger(finalMetadata.height) ||
        finalMetadata.width < 1 || finalMetadata.height < 1 ||
        finalMetadata.width > 2400 || finalMetadata.height > 2400) {
      fail('image_reencode_failed');
    }

    const key = createMediaObjectKey('webp');
    publishedPath = path.join(realStorage, key);
    await fsp.link(outputPath, publishedPath);
    await fsp.chmod(publishedPath, 0o600);
    await fsp.unlink(inputPath);
    await fsp.unlink(outputPath);
    return Object.freeze({
      key,
      metadata: Object.freeze({
        format: 'webp',
        mimeType: 'image/webp',
        extension: 'webp',
        width: finalMetadata.width,
        height: finalMetadata.height,
        bytes: outputStat.size
      }),
      path: publishedPath
    });
  } catch (error) {
    await fsp.unlink(inputPath).catch(() => {});
    await fsp.unlink(outputPath).catch(() => {});
    if (publishedPath) await fsp.unlink(publishedPath).catch(() => {});
    throw error;
  }
}

module.exports = {
  DEFAULT_LIMITS,
  validateImageBuffer,
  validateImageFile,
  createMediaObjectKey,
  assertMediaStorageDirectory,
  persistImageStream
};
