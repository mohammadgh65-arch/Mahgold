'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { buildStagePackage, validateUstarArchive, MANIFEST_NAME } = require('./stage-package');
const { safeRelative } = require('./stage-deploy-manifest');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env || process.env,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'ignore',
    maxBuffer: 8 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    throw new Error(options.failureCode || 'stage_rehearsal_command_failed');
  }
  return result.stdout || '';
}

function digestFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function listenPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForHttp(url, child, expectedStatus, expectedBody) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('stage_api_exited_before_health_check');
    try {
      const response = await fetch(url, { redirect: 'manual' });
      const body = await response.text();
      if (response.status === expectedStatus &&
          (!expectedBody || body.includes(expectedBody))) {
        return { status: response.status, body };
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('stage_api_health_check_timeout');
}

async function main() {
  const sourceRoot = fs.realpathSync(process.argv[2] || __dirname);
  const archive = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'mahgold-stage-deploy.tar'));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mahgold-stage62-'));
  const extractedRoot = path.join(workspace, 'extracted');
  let child = null;

  try {
    const built = buildStagePackage(sourceRoot, archive);
    const inspectedEntries = validateUstarArchive(archive);
    const entries = inspectedEntries.map(entry => entry.path);
    const expected = [...built.manifest.files.map(file => file.path), MANIFEST_NAME].sort();
    if (entries.length !== expected.length ||
        new Set(entries).size !== entries.length ||
        JSON.stringify([...entries].sort()) !== JSON.stringify(expected) ||
        entries.some(entry => !safeRelative(entry))) {
      throw new Error('stage_archive_entries_not_exact');
    }
    const archiveSha256 = digestFile(archive);
    if (archiveSha256 !== built.archiveSha256) throw new Error('stage_archive_digest_changed');

    fs.mkdirSync(extractedRoot, { mode: 0o700 });
    run('tar', ['--no-same-owner', '--no-same-permissions', '-xf', archive, '-C', extractedRoot],
      { failureCode: 'stage_archive_extract_failed' });

    const extractedManifest = JSON.parse(fs.readFileSync(path.join(extractedRoot, MANIFEST_NAME), 'utf8'));
    if (JSON.stringify(extractedManifest) !== JSON.stringify(built.manifest)) {
      throw new Error('stage_extracted_manifest_mismatch');
    }
    for (const file of built.manifest.files) {
      const target = path.join(extractedRoot, file.path);
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== file.sizeBytes ||
          digestFile(target) !== file.sha256) {
        throw new Error('stage_extracted_file_integrity_mismatch');
      }
    }

    const deploymentPackage = JSON.parse(fs.readFileSync(path.join(extractedRoot, 'package.json'), 'utf8'));
    const deploymentScripts = deploymentPackage.scripts || {};
    if (JSON.stringify(Object.keys(deploymentScripts).sort()) !== JSON.stringify(['start']) ||
        deploymentScripts.start !== 'node app.js') {
      throw new Error('stage_deployment_package_scripts_not_runtime_only');
    }

    // Install only in this fresh extracted temp directory. No project node_modules is reused.
    run('npm', ['ci', '--no-audit', '--no-fund'], {
      cwd: extractedRoot,
      failureCode: 'stage_clean_npm_ci_failed'
    });

    const sharp = require(path.join(extractedRoot, 'node_modules', 'sharp'));
    const sharpMetadata = sharp.versions;
    if (!sharpMetadata || !sharpMetadata.vips) throw new Error('stage_sharp_libvips_not_loaded');

    // Exercise the actual extracted Sharp/libvips pipeline without relying on
    // the repository-only diagnostic script (which is intentionally not packaged).
    const sharpResult = await sharp({
      create: {
        width: 96,
        height: 64,
        channels: 3,
        background: { r: 10, g: 20, b: 30 }
      }
    }).webp().toBuffer({ resolveWithObject: true });
    if (sharpResult.info.format !== 'webp' || sharpResult.info.width !== 96 ||
        sharpResult.info.height !== 64 || sharpResult.data.length === 0) {
      throw new Error('stage_extracted_sharp_pipeline_failed');
    }

    const port = await listenPort();
    const testSecret = Buffer.alloc(32, 0x5a).toString('base64');
    const testEnv = {
      PATH: process.env.PATH,
      HOME: workspace,
      TMPDIR: workspace,
      NODE_ENV: 'test',
      PORT: String(port),
      DATABASE_URL: process.env.DATABASE_URL,
      OTP_HMAC_SECRET: 'stage62-otp-secret-only-not-production-000000000000',
      RATE_HMAC_SECRET: 'stage62-rate-secret-only-not-production-000000000000',
      RECOVERY_HMAC_SECRET: 'stage62-recovery-secret-only-not-production-000000000000',
      MFA_ENCRYPTION_KEY: testSecret,
      ALLOWED_ORIGINS: '',
      TRUST_PROXY: '0'
    };
    if (!testEnv.DATABASE_URL) throw new Error('stage_disposable_database_url_missing');

    child = spawn(process.execPath, ['app.js'], {
      cwd: extractedRoot,
      env: testEnv,
      stdio: 'ignore'
    });

    const base = 'http://127.0.0.1:' + port;
    const health = await waitForHttp(base + '/api/health', child, 200, '"service":"mahgold-api"');
    const ready = await waitForHttp(base + '/api/ready', child, 200, '"database":"available"');

    const adminPage = await fetch(base + '/admin');
    const adminHtml = await adminPage.text();
    if (adminPage.status !== 200 || !adminHtml.includes('ورود به پنل مدیریت') || !adminHtml.includes('محصولات و دسته‌ها')) {
      throw new Error('stage_admin_dashboard_page_check_failed');
    }
    const dashboardAssets = await Promise.all([
      fetch(base + '/admin/dashboard.js'),
      fetch(base + '/admin/dashboard.css'),
      fetch(base + '/admin/admin-session.js')
    ]);
    if (dashboardAssets.some(response => response.status !== 200)) {
      throw new Error('stage_admin_dashboard_asset_check_failed');
    }
    const catalogPage = await fetch(base + '/admin/catalog');
    if (catalogPage.status !== 200 || !/^<!doctype html/i.test(await catalogPage.text())) {
      throw new Error('stage_admin_catalog_page_check_failed');
    }
    const catalogAssets = await Promise.all([
      fetch(base + '/admin/catalog.js'),
      fetch(base + '/admin/catalog.css')
    ]);
    if (catalogAssets.some(response => response.status !== 200)) {
      throw new Error('stage_admin_catalog_asset_check_failed');
    }
    const csrfGuard = await fetch(base + '/api/admin-auth/csrf', { method: 'POST' });
    if (csrfGuard.status !== 401) {
      throw new Error('stage_admin_csrf_auth_guard_check_failed');
    }
    const contentPage = await fetch(base + '/admin/site-content-editor');
    if (contentPage.status !== 200 || !/^<!doctype html/i.test(await contentPage.text())) {
      throw new Error('stage_content_editor_static_page_check_failed');
    }

    process.stdout.write(JSON.stringify({
      stage: 62,
      result: 'isolated-package-install-and-runtime-rehearsal-success',
      archive_sha256: archiveSha256,
      archive_bytes: built.archiveBytes,
      archive_members: entries.length,
      clean_npm_ci: 'success',
      deployment_package_scripts: Object.keys(deploymentScripts),
      sharp_libvips: sharpMetadata.vips,
      extracted_sharp_smoke: 'success',
      api_health_status: health.status,
      api_readiness_status: ready.status,
      admin_dashboard_status: adminPage.status,
      admin_dashboard_assets_status: dashboardAssets.map(response => response.status),
      admin_catalog_status: catalogPage.status,
      admin_catalog_assets_status: catalogAssets.map(response => response.status),
      admin_csrf_guard_status: csrfGuard.status,
      database: 'disposable-ci-postgresql-only',
      payment_enabled: false,
      production_or_host_accessed: false
    }) + '\n');
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 3000))
      ]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write('STAGE62_REHEARSAL_FAILED ' + error.message + '\n');
  process.exitCode = 1;
});
