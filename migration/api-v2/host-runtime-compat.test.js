'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertStageRuntimeCompatible } = require('./host-runtime-compat');

const base = {
  nodeVersion: '22.23.0',
  platform: 'linux',
  architecture: 'x64',
  cpuSse42: true,
  libcFamily: 'glibc',
  glibcVersion: '2.28.0',
  muslVersion: null
};

test('accepts the declared minimum Node, glibc and CPU baseline', () => {
  assert.doesNotThrow(() => assertStageRuntimeCompatible(base));
});

test('rejects Node versions below the package engine requirement', () => {
  for (const nodeVersion of ['22.22.9', '22.0.0', '20.19.0', '18.20.0']) {
    assert.throws(() => assertStageRuntimeCompatible({ ...base, nodeVersion }), /Node.js 22.23.0 or newer/);
  }
});

test('rejects malformed or unknown Node versions', () => {
  for (const nodeVersion of [null, 'v22.23.0', '22.23', 'unknown']) {
    assert.throws(() => assertStageRuntimeCompatible({ ...base, nodeVersion }), /version could not be established/);
  }
});

test('fails closed when Linux x64 SSE4.2 is absent or unknown', () => {
  for (const cpuSse42 of [false, null, undefined]) {
    assert.throws(() => assertStageRuntimeCompatible({ ...base, cpuSse42 }), /SSE4.2 support is missing or could not be established/);
  }
});

test('rejects glibc below 2.28 and accepts newer versions', () => {
  assert.throws(() => assertStageRuntimeCompatible({ ...base, glibcVersion: '2.27.9' }), /glibc 2.28 or newer/);
  assert.doesNotThrow(() => assertStageRuntimeCompatible({ ...base, glibcVersion: '2.43.0' }));
  assert.doesNotThrow(() => assertStageRuntimeCompatible({ ...base, glibcVersion: '2.43' }));
});

test('rejects musl below 1.2.5 and accepts the minimum', () => {
  const musl = { ...base, libcFamily: 'musl', glibcVersion: null, muslVersion: '1.2.5' };
  assert.doesNotThrow(() => assertStageRuntimeCompatible(musl));
  assert.throws(() => assertStageRuntimeCompatible({ ...musl, muslVersion: '1.2.4' }), /musl 1.2.5 or newer/);
});

test('rejects unknown Linux x64 libc and does not apply x64 checks to other platforms', () => {
  assert.throws(() => assertStageRuntimeCompatible({ ...base, libcFamily: 'unknown' }), /libc family could not be established/);
  assert.doesNotThrow(() => assertStageRuntimeCompatible({
    nodeVersion: '22.23.0', platform: 'darwin', architecture: 'arm64',
    cpuSse42: null, libcFamily: 'unknown', glibcVersion: null, muslVersion: null
  }));
});
