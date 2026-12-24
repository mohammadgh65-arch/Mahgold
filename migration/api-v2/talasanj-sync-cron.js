'use strict';

const fs = require('node:fs');

const DEFAULT_SYNC_URL = 'https://stage.mah-gold.ir/internal/market-quotes/gold-18k/sync';
const DEFAULT_SECRET_FILE = '/home/mahgoldi/.mahgold-stage-sync-secret';

function readSecret() {
  if (typeof process.env.TALASANJ_SYNC_SECRET === 'string' &&
      process.env.TALASANJ_SYNC_SECRET.length >= 32 &&
      process.env.TALASANJ_SYNC_SECRET.length <= 512 &&
      /^[A-Za-z0-9._~-]+$/.test(process.env.TALASANJ_SYNC_SECRET)) {
    return process.env.TALASANJ_SYNC_SECRET.trim();
  }
  const secretFile = process.env.TALASANJ_SYNC_SECRET_FILE || DEFAULT_SECRET_FILE;
  const secret = fs.readFileSync(secretFile, 'utf8').trim();
  if (secret.length < 32 || secret.length > 512 || !/^[A-Za-z0-9._~-]+$/.test(secret)) {
    throw new Error('sync_secret_file_invalid');
  }
  return secret;
}

async function main() {
  const endpoint = process.env.MAHGOLD_SYNC_URL || DEFAULT_SYNC_URL;
  const secret = readSecret();
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.hostname !== 'stage.mah-gold.ir' ||
      url.pathname !== '/internal/market-quotes/gold-18k/sync') {
    throw new Error('sync_endpoint_must_be_https_stage_route');
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000)
  });

  let body = {};
  try { body = await response.json(); } catch (_) {}

  if (response.status === 409 && body.error === 'sync_already_running') {
    process.stdout.write('TALASANJ_SYNC_SKIPPED already_running\n');
    return;
  }
  if (!response.ok || body.ok !== true) {
    const code = typeof body.error === 'string' && /^[a-z0-9_]{1,80}$/.test(body.error)
      ? body.error : 'quote_sync_failed';
    process.stderr.write('TALASANJ_SYNC_FAILED ' + code + '\n');
    process.exitCode = 1;
    return;
  }

  process.stdout.write('TALASANJ_SYNC_OK\n');
}

main().catch(error => {
  const code = error && typeof error.message === 'string' &&
    /^[a-z0-9_]{1,80}$/.test(error.message) ? error.message : 'runner_failed';
  process.stderr.write('TALASANJ_SYNC_FAILED ' + code + '\n');
  process.exitCode = 1;
});
