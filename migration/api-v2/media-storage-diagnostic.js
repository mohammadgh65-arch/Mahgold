'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

// Read-only diagnostic: never creates, chmods, writes, or returns filesystem paths.
async function inspectMediaStorage({ storageDir, webRoot, publicReadEnabled = false }) {
  const result = {
    configured: typeof storageDir === 'string' && storageDir.trim() !== '' && path.isAbsolute(storageDir),
    directory_exists: false,
    directory_is_real: false,
    private_permissions: false,
    outside_web_root: false,
    writable_by_process: false,
    public_reads_disabled: publicReadEnabled !== true
  };
  if (!result.configured || typeof webRoot !== 'string' || !path.isAbsolute(webRoot)) return result;

  let storageStat;
  let realStorage;
  let realRoot;
  try {
    storageStat = await fs.lstat(storageDir);
    result.directory_exists = storageStat.isDirectory();
    result.directory_is_real = storageStat.isDirectory() && !storageStat.isSymbolicLink();
    if (!result.directory_is_real) return result;
    realStorage = await fs.realpath(storageDir);
    realRoot = await fs.realpath(webRoot);
  } catch (_) {
    return result;
  }

  const mode = storageStat.mode & 0o777;
  result.private_permissions = (mode & 0o077) === 0 && (mode & 0o700) === 0o700;
  result.outside_web_root = !isInside(realRoot, realStorage) && !isInside(realStorage, realRoot);
  try {
    await fs.access(realStorage, require('node:fs').constants.W_OK);
    result.writable_by_process = true;
  } catch (_) {}
  return result;
}

module.exports = { inspectMediaStorage };
