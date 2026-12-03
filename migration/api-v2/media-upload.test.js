'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateImageBuffer,
  createMediaObjectKey,
  assertMediaStorageDirectory
} = require('./media-upload');

function png(width = 320, height = 240) {
  const b = Buffer.alloc(33);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8; b[25] = 6;
  b.write('IDAT', 29, 'ascii');
  return b;
}

function webpVp8x(width = 400, height = 300) {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(22, 4);
  b.write('WEBP', 8, 'ascii');
  b.write('VP8X', 12, 'ascii');
  b.writeUInt32LE(10, 16);
  b[24] = (width - 1) & 255;
  b[25] = ((width - 1) >> 8) & 255;
  b[26] = ((width - 1) >> 16) & 255;
  b[27] = (height - 1) & 255;
  b[28] = ((height - 1) >> 8) & 255;
  b[29] = ((height - 1) >> 16) & 255;
  return b;
}

function jpeg(width = 640, height = 480) {
  const b = Buffer.from([
    0xff,0xd8, 0xff,0xc0, 0x00,0x11, 0x08,
    (height >> 8) & 255, height & 255,
    (width >> 8) & 255, width & 255,
    0x03, 0x01,0x11,0x00, 0x02,0x11,0x00, 0x03,0x11,0x00,
    0xff,0xd9
  ]);
  return b;
}

test('accepts PNG using its binary signature and IHDR dimensions', () => {
  assert.deepEqual(validateImageBuffer(png()), {
    format: 'png', mimeType: 'image/png', extension: 'png',
    width: 320, height: 240, bytes: 33
  });
});

test('accepts JPEG and reads a supported SOF marker', () => {
  const result = validateImageBuffer(jpeg());
  assert.equal(result.mimeType, 'image/jpeg');
  assert.equal(result.width, 640);
  assert.equal(result.height, 480);
});

test('accepts WebP VP8X and extracts canvas dimensions', () => {
  const result = validateImageBuffer(webpVp8x());
  assert.equal(result.mimeType, 'image/webp');
  assert.equal(result.width, 400);
  assert.equal(result.height, 300);
});

test('rejects non-buffer and empty payloads', () => {
  assert.throws(() => validateImageBuffer('image'), { code: 'invalid_image_payload' });
  assert.throws(() => validateImageBuffer(Buffer.alloc(0)), { code: 'empty_image' });
});

test('rejects a payload over the byte limit', () => {
  assert.throws(() => validateImageBuffer(png(), { maxBytes: 10 }), { code: 'image_too_large' });
});

test('rejects SVG, GIF, HTML and unknown signatures', () => {
  for (const body of [
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    Buffer.from('GIF89a'),
    Buffer.from('<script>alert(1)</script>'),
    Buffer.from('not an image')
  ]) assert.throws(() => validateImageBuffer(body), { code: 'unsupported_or_malformed_image' });
});

test('rejects malformed image headers and missing dimensions', () => {
  const brokenPng = Buffer.from([137,80,78,71,13,10,26,10]);
  assert.throws(() => validateImageBuffer(brokenPng), { code: 'unsupported_or_malformed_image' });
  const brokenJpeg = Buffer.from([0xff,0xd8,0xff,0xc0,0x00,0x11]);
  assert.throws(() => validateImageBuffer(brokenJpeg), { code: 'unsupported_or_malformed_image' });
});

test('rejects zero dimensions and excessive dimensions/pixel count', () => {
  assert.throws(() => validateImageBuffer(png(0, 20)), { code: 'invalid_image_dimensions' });
  assert.throws(() => validateImageBuffer(png(7000, 20)), { code: 'image_dimensions_exceeded' });
  assert.throws(() => validateImageBuffer(png(5000, 5000)), { code: 'image_dimensions_exceeded' });
});

test('uses server-generated random object names, never a client filename', () => {
  const a = createMediaObjectKey('png');
  const b = createMediaObjectKey('png');
  assert.match(a, /^[0-9a-f-]{36}\.png$/);
  assert.notEqual(a, b);
  assert.throws(() => createMediaObjectKey('../evil'), { code: 'unsupported_image_format' });
});

test('requires a configured storage directory before any disk write', () => {
  assert.equal(assertMediaStorageDirectory('/outside/app/media'), '/outside/app/media');
  assert.throws(() => assertMediaStorageDirectory(' '), { code: 'media_storage_dir_required' });
});

test('streams a validated image to a private random file outside the web root', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { Readable } = require('node:stream');
  const sharp = require('sharp');
  const validPng = await sharp({ create: { width: 320, height: 240, channels: 4, background: { r: 220, g: 40, b: 80, alpha: 1 } } }).png().toBuffer();
  const { persistImageStream } = require('./media-upload');
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-'));
  const webRoot = path.join(base, 'public'), storageDir = path.join(base, 'private-media');
  await fs.mkdir(webRoot);
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const result = await persistImageStream(Readable.from([validPng]), { storageDir, webRoot });
  assert.match(result.key, /^[0-9a-f-]{36}\.webp$/);
  assert.equal(result.metadata.mimeType, 'image/webp');
  assert.equal(result.metadata.width, 320);
  assert.equal(result.metadata.height, 240);
  assert.equal((await fs.stat(result.path)).mode & 0o777, 0o600);
  const output = await sharp(result.path).metadata();
  assert.equal(output.format, 'webp');
  assert.equal(output.width, 320);
  assert.equal(output.height, 240);
  assert.deepEqual((await fs.readdir(storageDir)).filter(name => name !== result.key), []);
});
test('rejects oversize streams and removes incomplete temporary objects', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { Readable } = require('node:stream');
  const sharp = require('sharp');
  const validPng = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).png().toBuffer();
  const { persistImageStream } = require('./media-upload');
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-limit-'));
  const webRoot = path.join(base, 'public'), storageDir = path.join(base, 'private-media');
  await fs.mkdir(webRoot);
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  await assert.rejects(persistImageStream(Readable.from([validPng]), { storageDir, webRoot, limits: { maxBytes: 10 } }), error => error.code === 'image_too_large');
  assert.deepEqual(await fs.readdir(storageDir), []);
});
test('refuses media storage inside the web root or without an absolute web root', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { Readable } = require('node:stream');
  const sharp = require('sharp');
  const validPng = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).png().toBuffer();
  const { persistImageStream } = require('./media-upload');
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-paths-'));
  const webRoot = path.join(base, 'public');
  await fs.mkdir(webRoot);
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  await assert.rejects(persistImageStream(Readable.from([validPng]), { storageDir: path.join(webRoot, 'uploads'), webRoot }), error => error.code === 'media_storage_must_be_outside_web_root');
  await assert.rejects(persistImageStream(Readable.from([validPng]), { storageDir: path.join(base, 'private-media') }), error => error.code === 'media_web_root_required');
});

test('validates staged image files without reading the whole upload into memory', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { validateImageFile } = require('./media-upload');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-file-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'image.tmp');
  await fs.writeFile(file, png(320, 240));
  const result = await validateImageFile(file);
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.width, 320);
  assert.equal(result.height, 240);
  await assert.rejects(validateImageFile(file, { maxBytes: 10 }), error => error.code === 'image_too_large');
});

test('rejects filesystem root and a parent directory containing the web root', async () => {
  const { Readable } = require('node:stream');
  const sharp = require('sharp');
  const validPng = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'green' } }).png().toBuffer();
  const { persistImageStream } = require('./media-upload');
  await assert.rejects(
    persistImageStream(Readable.from([validPng]), { storageDir: '/', webRoot: '/tmp/mahgold-public' }),
    error => error.code === 'media_storage_directory_invalid'
  );
  await assert.rejects(
    persistImageStream(Readable.from([validPng]), { storageDir: '/tmp/mahgold-parent', webRoot: '/tmp/mahgold-parent/public' }),
    error => error.code === 'media_storage_directory_invalid'
  );
});


test('re-encodes a valid PNG plus trailing payload into clean metadata-free WebP', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { Readable } = require('node:stream');
  const sharp = require('sharp');
  const { persistImageStream } = require('./media-upload');
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-sanitize-'));
  const webRoot = path.join(base, 'public'), storageDir = path.join(base, 'private-media');
  await fs.mkdir(webRoot);
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const cleanPng = await sharp({ create: { width: 120, height: 80, channels: 3, background: 'orange' } }).png().toBuffer();
  const polyglotLike = Buffer.concat([cleanPng, Buffer.from('<script>must not survive</script>')]);
  const result = await persistImageStream(Readable.from([polyglotLike]), { storageDir, webRoot });
  assert.equal(result.metadata.mimeType, 'image/webp');
  const output = await sharp(result.path).metadata();
  assert.equal(output.format, 'webp');
  assert.equal(output.width, 120);
  assert.equal(output.height, 80);
  assert.equal(output.exif, undefined);
  assert.equal(output.xmp, undefined);
  assert.equal(output.iptc, undefined);
  const bytes = await fs.readFile(result.path);
  assert.equal(bytes.includes(Buffer.from('<script>')), false);
});
