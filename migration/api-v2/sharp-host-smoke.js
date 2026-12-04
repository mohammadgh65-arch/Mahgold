'use strict';

// Stage-host diagnostic only. This script does not start the API, read secrets,
// connect to PostgreSQL, access the network, or write outside os.tmpdir().
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');
const sharp = require('sharp');
const { persistImageStream } = require('./media-upload');

async function main() {
  let cpuSse42 = null;
  if (process.platform === 'linux' && process.arch === 'x64') {
    try {
      const cpuInfo = await fs.readFile('/proc/cpuinfo', 'utf8');
      const flags = cpuInfo.match(/^flags\s*:\s*(.+)$/m);
      cpuSse42 = Boolean(flags && flags[1].split(/\s+/).includes('sse4_2'));
    } catch (_) {
      cpuSse42 = null;
    }
  }
  const report = process.report && process.report.getReport
    ? process.report.getReport().header
    : {};
  let muslVersion = null;
  let libcFamily = report.glibcVersionRuntime ? 'glibc' : 'unknown';
  if (process.platform === 'linux' && !report.glibcVersionRuntime) {
    // musl's ldd identifies itself explicitly; do not treat every non-glibc
    // runtime as musl because that would silently skip the minimum-version gate.
    const ldd = spawnSync('ldd', ['--version'], { encoding: 'utf8', timeout: 3000 });
    const lddText = String(ldd.stdout || '') + '\\n' + String(ldd.stderr || '');
    if (/musl/i.test(lddText)) {
      libcFamily = 'musl';
      const match = lddText.match(/(?:Version\\s+|musl[^\\d]*)(\\d+\\.\\d+(?:\\.\\d+)?)/i);
      muslVersion = match ? match[1] : null;
    }
  }
  const diagnostics = {
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    glibcRuntime: report.glibcVersionRuntime || null,
    libcFamily,
    muslVersion,
    cpuSse42,
    sharp: sharp.versions.sharp,
    libvips: sharp.versions.vips,
    formats: {
      pngInput: Boolean(sharp.format.png && sharp.format.png.input.file),
      webpOutput: Boolean(sharp.format.webp && sharp.format.webp.output.file)
    }
  };

  console.log('SHARP_HOST_DIAGNOSTICS ' + JSON.stringify(diagnostics));

  if (process.versions.node.split('.').map(Number)[0] < 20) {
    throw new Error('Node.js runtime is below Sharp Node-API v9 minimum');
  }
  if (process.platform === 'linux' && process.arch === 'x64' && cpuSse42 === false) {
    throw new Error('Linux x64 CPU does not advertise the required SSE4.2 feature');
  }
  if (process.platform === 'linux' && process.arch === 'x64') {
    if (libcFamily === 'glibc') {
      const [major, minor] = report.glibcVersionRuntime.split('.').map(Number);
      if (major < 2 || (major === 2 && minor < 28)) {
        throw new Error('glibc is older than the Sharp 0.34.5 Linux x64 baseline (2.28)');
      }
    } else if (libcFamily === 'musl') {
      if (!muslVersion) throw new Error('musl detected but its version could not be established');
      const [major, minor, patch = 0] = muslVersion.split('.').map(Number);
      if (major < 1 || (major === 1 && (minor < 2 || (minor === 2 && patch < 5)))) {
        throw new Error('musl is older than the Sharp 0.34.5 Linux x64 baseline (1.2.5)');
      }
    } else {
      throw new Error('Linux x64 libc family could not be established safely');
    }
  }
  if (!diagnostics.formats.pngInput || !diagnostics.formats.webpOutput) {
    throw new Error('Required PNG input or WebP output codec is unavailable');
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-sharp-check-'));
  const webRoot = path.join(tempRoot, 'stage-web-root');
  const storageDir = path.join(tempRoot, 'private-media');
  let saved;

  try {
    await fs.mkdir(webRoot, { recursive: true, mode: 0o700 });
    await fs.mkdir(storageDir, { recursive: true, mode: 0o700 });

    // Synthetic fixture generated in memory; no customer or production media.
    const fixture = Buffer.from(
      '<svg width="96" height="64" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="96" height="64" fill="#d4af37"/>' +
      '<circle cx="48" cy="32" r="18" fill="#202020"/></svg>'
    );
    const input = await sharp(fixture).png().toBuffer();

    saved = await persistImageStream(Readable.from([input]), {
      storageDir,
      webRoot,
      limits: { maxBytes: 8 * 1024 * 1024, maxWidth: 6000, maxHeight: 6000, maxPixels: 24000000 }
    });

    const expectedPath = path.join(storageDir, saved.key);
    if (saved.path !== expectedPath) throw new Error('Output escaped isolated media directory');
    const stat = await fs.stat(saved.path);
    const mode = stat.mode & 0o777;
    if (!stat.isFile() || stat.size < 1 || mode !== 0o600) {
      throw new Error('Output file type, size, or private permissions are invalid');
    }

    const output = await sharp(saved.path).metadata();
    if (output.format !== 'webp' || output.width !== 96 || output.height !== 64) {
      throw new Error('Normalized WebP metadata does not match expected fixture');
    }

    const entries = await fs.readdir(storageDir);
    if (entries.length !== 1 || entries[0] !== saved.key) {
      throw new Error('Temporary upload artifacts remain in the isolated media directory');
    }

    console.log('SHARP_HOST_SMOKE_SUCCESS ' + JSON.stringify({
      format: output.format,
      width: output.width,
      height: output.height,
      bytes: stat.size,
      fileMode: mode.toString(8),
      storageIsolation: true,
      databaseAccess: false,
      networkAccess: false
    }));
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('SHARP_HOST_SMOKE_FAILED ' + (error && error.message ? error.message : 'unknown error'));
  process.exitCode = 1;
});
