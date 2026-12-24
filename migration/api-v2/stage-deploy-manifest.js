'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { builtinModules } = require('node:module');

const FORBIDDEN = /(^|\/)(?:\.git|node_modules|coverage|\.cache|test|tests|e2e|fixtures|backups?|uploads?)(?:\/|$)|(^|\/)\.env(?:\.|$)|(^|\/)(?:.*\.(?:test|spec)\.[cm]?js|.*\.(?:pem|key|p12|pfx|log|sql\.dump))$/i;

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 &&
    !value.startsWith('/') && !value.includes('\\') &&
    value.split('/').every(part => part && part !== '.' && part !== '..');
}

function sameMap(left, right) {
  const a = left || {}, b = right || {};
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((key, index) => key === bk[index] && a[key] === b[key]);
}

const EMBEDDED_SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bre_[A-Za-z0-9]{20,}\b/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  /\bpostgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]+@/
];

function assertNoEmbeddedSecrets(bytes, relative) {
  const source = bytes.toString('utf8');
  if (EMBEDDED_SECRET_PATTERNS.some(pattern => pattern.test(source))) {
    throw new Error('embedded_secret_pattern_detected:' + relative);
  }
}

function buildManifest(rootDirectory) {
  const root = fs.realpathSync(rootDirectory);
  const packageJsonPath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

  if (pkg.engines?.node !== '>=22.23.0') throw new Error('unexpected_node_engine');
  if (lock.lockfileVersion !== 3 || lock.packages?.['']?.name !== pkg.name ||
      !sameMap(lock.packages[''].dependencies, pkg.dependencies) ||
      lock.packages[''].engines?.node !== pkg.engines.node) {
    throw new Error('package_lock_mismatch');
  }

  const selected = new Set(['package.json', 'package-lock.json']);
  // Browser-loaded runtime assets are not visible to the CommonJS dependency
  // walker. Keep this explicit list in the deployment manifest.
  const requiredRuntimeAssets = ['customer-auth-bridge.js', 'talasanj-sync-cron.js'];
  for (const asset of requiredRuntimeAssets) {
    if (!safeRelative(asset) || FORBIDDEN.test(asset)) throw new Error('unsafe_required_runtime_asset_path');
    const assetPath = path.join(root, asset);
    const assetStat = fs.lstatSync(assetPath);
    if (!assetStat.isFile() || assetStat.isSymbolicLink()) throw new Error('required_runtime_asset_not_regular');
    selected.add(asset);
  }
  const queue = ['app.js'];
  while (queue.length) {
    const relative = queue.pop();
    if (!safeRelative(relative) || FORBIDDEN.test(relative)) throw new Error('unsafe_runtime_path');
    if (selected.has(relative)) continue;
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('runtime_file_not_regular');
    selected.add(relative);
    const source = fs.readFileSync(absolute, 'utf8');
    for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      const request = match[1];
      if (request.startsWith('./') || request.startsWith('../')) {
        const normalizedTarget = path.posix.normalize(path.posix.join(path.posix.dirname(relative), request));
        const target = normalizedTarget.endsWith('.js') ? normalizedTarget : normalizedTarget + '.js';
        if (!safeRelative(target) || FORBIDDEN.test(target)) throw new Error('unsafe_dependency_path');
        queue.push(target);
      } else if (!request.startsWith('node:') && !builtinModules.includes(request)) {
        const dependencyName = request.startsWith('@')
          ? request.split('/').slice(0, 2).join('/')
          : request.split('/')[0];
        if (!Object.hasOwn(pkg.dependencies || {}, dependencyName)) {
          throw new Error('undeclared_runtime_dependency:' + dependencyName);
        }
      }
    }
    for (const match of source.matchAll(/path\.join\(__dirname,\s*['"]([^'"]+)['"]\)/g)) {
      const asset = match[1];
      if (!safeRelative(asset) || FORBIDDEN.test(asset)) throw new Error('unsafe_static_asset_path');
      const assetPath = path.join(root, asset);
      const assetStat = fs.lstatSync(assetPath);
      if (!assetStat.isFile() || assetStat.isSymbolicLink()) throw new Error('static_asset_not_regular');
      selected.add(asset);
    }
  }

  const files = [...selected].sort().map(relative => {
    if (!safeRelative(relative) || FORBIDDEN.test(relative)) throw new Error('forbidden_file_in_manifest');
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('manifest_file_not_regular');
    const bytes = fs.readFileSync(absolute);
    assertNoEmbeddedSecrets(bytes, relative);
    return {
      path: relative,
      sizeBytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex')
    };
  });

  return {
    format: 'mahgold-stage-deploy-manifest-v1',
    package: pkg.name,
    version: pkg.version,
    nodeEngine: pkg.engines.node,
    lockfileVersion: lock.lockfileVersion,
    fileCount: files.length,
    files
  };
}

if (require.main === module) {
  try {
    const root = process.argv[2] ? path.resolve(process.argv[2]) : __dirname;
    process.stdout.write(JSON.stringify(buildManifest(root), null, 2) + '\n');
  } catch (error) {
    process.stderr.write('STAGE_MANIFEST_FAILED ' + error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { buildManifest, safeRelative };
