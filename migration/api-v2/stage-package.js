'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { buildManifest, safeRelative } = require('./stage-deploy-manifest');

const MANIFEST_NAME = 'mahgold-deployment-manifest.json';

function runTar(args) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error('tar_unavailable');
  if (result.status !== 0) throw new Error('tar_operation_failed');
  return result.stdout || '';
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function listFiles(root) {
  const result = [];
  function walk(directory, prefix) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isSymbolicLink()) throw new Error('archive_symlink_rejected');
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full, relative);
      else if (entry.isFile()) result.push(relative);
      else throw new Error('archive_special_file_rejected');
    }
  }
  walk(root, '');
  return result.sort();
}


function readTarString(buffer, start, length) {
  const field = buffer.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString('utf8');
}

function readTarOctal(buffer, start, length) {
  const value = buffer.subarray(start, start + length).toString('ascii').replace(/\0.*$/, '').trim();
  if (!/^[0-7]+$/.test(value)) throw new Error('archive_invalid_octal_field');
  return Number.parseInt(value, 8);
}

// Preflight the complete USTAR stream before extraction. Only regular files
// produced by this builder are accepted; links, devices, PAX/GNU extensions,
// duplicate names, traversal and malformed/truncated headers fail closed.
function validateUstarArchive(archivePath) {
  const data = fs.readFileSync(archivePath);
  const block = 512;
  const entries = [];
  const seen = new Set();
  let offset = 0;
  let zeroBlocks = 0;

  while (offset + block <= data.length) {
    const header = data.subarray(offset, offset + block);
    if (header.every(byte => byte === 0)) {
      zeroBlocks++;
      offset += block;
      if (zeroBlocks === 2) break;
      continue;
    }
    if (zeroBlocks !== 0) throw new Error('archive_nonzero_after_terminator');
    if (readTarString(header, 257, 6) !== 'ustar') throw new Error('archive_not_ustar');
    const storedChecksum = readTarOctal(header, 148, 8);
    let checksum = 0;
    for (let i = 0; i < block; i++) checksum += (i >= 148 && i < 156) ? 32 : header[i];
    if (checksum !== storedChecksum) throw new Error('archive_header_checksum_mismatch');

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const relative = prefix ? prefix + '/' + name : name;
    if (!safeRelative(relative)) throw new Error('archive_unsafe_path');
    const type = header[156];
    if (type !== 0 && type !== 48) throw new Error('archive_non_regular_entry');
    if (readTarString(header, 157, 100) !== '') throw new Error('archive_link_target_rejected');
    if (seen.has(relative)) throw new Error('archive_duplicate_entry');
    seen.add(relative);
    const size = readTarOctal(header, 124, 12);
    const bodyStart = offset + block;
    const paddedSize = Math.ceil(size / block) * block;
    if (bodyStart + paddedSize > data.length) throw new Error('archive_truncated_entry');
    entries.push({ path: relative, sizeBytes: size });
    offset = bodyStart + paddedSize;
  }

  if (zeroBlocks < 2) throw new Error('archive_missing_terminator');
  if (data.subarray(offset).some(byte => byte !== 0)) throw new Error('archive_nonzero_trailing_data');
  return entries;
}

function buildStagePackage(rootDirectory, outputFile) {
  const root = fs.realpathSync(rootDirectory);
  const output = path.resolve(outputFile);
  if (output === root || output.startsWith(root + path.sep)) throw new Error('archive_must_be_outside_source');
  if (fs.existsSync(output)) throw new Error('archive_output_exists');
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const manifest = buildManifest(root);
  // The repository package.json also contains maintenance, bootstrap, worker,
  // and test scripts whose source files are intentionally excluded from the
  // production-shaped Stage payload. Publish a runtime-only package manifest
  // so every advertised command exists in the archive.
  const sourcePackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const deploymentPackage = { ...sourcePackage, scripts: { start: 'node app.js' } };
  const deploymentPackageBytes = Buffer.from(JSON.stringify(deploymentPackage, null, 2) + '\\n');
  const packageEntry = manifest.files.find(file => file.path === 'package.json');
  if (!packageEntry) throw new Error('deployment_package_manifest_entry_missing');
  packageEntry.sizeBytes = deploymentPackageBytes.length;
  packageEntry.sha256 = crypto.createHash('sha256').update(deploymentPackageBytes).digest('hex');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mahgold-stage-package-'));
  const stageRoot = path.join(tempRoot, 'payload');
  const verifyRoot = path.join(tempRoot, 'verify');
  const temporaryArchive = path.join(path.dirname(output), '.' + path.basename(output) + '.tmp-' + process.pid);
  fs.mkdirSync(stageRoot, { mode: 0o700 });
  fs.mkdirSync(verifyRoot, { mode: 0o700 });

  try {
    for (const file of manifest.files) {
      if (!safeRelative(file.path)) throw new Error('unsafe_manifest_path');
      const source = path.join(root, file.path);
      const stat = fs.lstatSync(source);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('archive_source_not_regular');
      const target = path.join(stageRoot, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      if (file.path === 'package.json') {
        fs.writeFileSync(target, deploymentPackageBytes, { flag: 'wx', mode: 0o644 });
      } else {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      }
      fs.chmodSync(target, 0o644);
      fs.utimesSync(target, 0, 0);
      if (fs.statSync(target).size !== file.sizeBytes || hashFile(target) !== file.sha256) {
        throw new Error('staged_copy_integrity_mismatch');
      }
    }

    const manifestPath = path.join(stageRoot, MANIFEST_NAME);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o644 });
    fs.utimesSync(manifestPath, 0, 0);
    const expected = [...manifest.files.map(file => file.path), MANIFEST_NAME].sort();
    const staged = listFiles(stageRoot);
    if (JSON.stringify(staged) !== JSON.stringify(expected)) throw new Error('staging_file_set_mismatch');

    runTar([
      '--format=ustar', '--sort=name', '--mtime=@0', '--owner=0', '--group=0',
      '--numeric-owner', '-cf', temporaryArchive, '-C', stageRoot, '--', ...expected
    ]);

    const inspectedEntries = validateUstarArchive(temporaryArchive);
    const archiveEntries = inspectedEntries.map(entry => entry.path).sort();
    if (JSON.stringify(archiveEntries) !== JSON.stringify(expected) ||
        inspectedEntries.some((entry, index) => entry.sizeBytes !== fs.statSync(path.join(stageRoot, entry.path)).size)) {
      throw new Error('archive_entry_validation_failed');
    }

    runTar(['--no-same-owner', '--no-same-permissions', '-xf', temporaryArchive, '-C', verifyRoot]);
    const extracted = listFiles(verifyRoot);
    if (JSON.stringify(extracted) !== JSON.stringify(expected)) throw new Error('archive_extraction_file_set_mismatch');
    for (const file of manifest.files) {
      const restored = path.join(verifyRoot, file.path);
      const stat = fs.lstatSync(restored);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== file.sizeBytes ||
          hashFile(restored) !== file.sha256) throw new Error('archive_extraction_integrity_mismatch');
    }
    const restoredManifest = JSON.parse(fs.readFileSync(path.join(verifyRoot, MANIFEST_NAME), 'utf8'));
    if (JSON.stringify(restoredManifest) !== JSON.stringify(manifest)) throw new Error('archive_manifest_mismatch');

    fs.renameSync(temporaryArchive, output);
    return {
      archivePath: output,
      archiveBytes: fs.statSync(output).size,
      archiveSha256: hashFile(output),
      fileCount: expected.length,
      manifest
    };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    fs.rmSync(temporaryArchive, { force: true });
  }
}

if (require.main === module) {
  try {
    if (!process.argv[3]) throw new Error('usage: node stage-package.js <api-root> <output.tar>');
    const result = buildStagePackage(process.argv[2] || __dirname, process.argv[3]);
    process.stdout.write(JSON.stringify({
      archivePath: result.archivePath,
      archiveBytes: result.archiveBytes,
      archiveSha256: result.archiveSha256,
      fileCount: result.fileCount,
      manifestFormat: result.manifest.format
    }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write('STAGE_PACKAGE_FAILED ' + error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { buildStagePackage, listFiles, validateUstarArchive, MANIFEST_NAME };
