'use strict';

function parseVersion(value, label, allowTwoParts = false) {
  const pattern = allowTwoParts ? /^\\d+\\.\\d+(?:\\.\\d+)?$/ : /^\\d+\\.\\d+\\.\\d+$/;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new Error(label + ' version could not be established');
  }
  const parts = value.split('.').map(Number);
  if (parts.length === 2) parts.push(0);
  return parts;
}

function atLeast(actual, minimum) {
  for (let i = 0; i < minimum.length; i += 1) {
    if (actual[i] > minimum[i]) return true;
    if (actual[i] < minimum[i]) return false;
  }
  return true;
}

function assertStageRuntimeCompatible(input) {
  const node = parseVersion(input.nodeVersion, 'Node.js');
  if (!atLeast(node, [22, 23, 0])) {
    throw new Error('Node.js 22.23.0 or newer is required by the Stage API package');
  }

  if (input.platform === 'linux' && input.architecture === 'x64') {
    if (input.cpuSse42 !== true) {
      throw new Error('Linux x64 SSE4.2 support is missing or could not be established');
    }
    if (input.libcFamily === 'glibc') {
      const glibc = parseVersion(input.glibcVersion, 'glibc', true);
      if (!atLeast(glibc, [2, 28, 0])) {
        throw new Error('glibc 2.28 or newer is required by the pinned Sharp binary');
      }
    } else if (input.libcFamily === 'musl') {
      const musl = parseVersion(input.muslVersion, 'musl', true);
      if (!atLeast(musl, [1, 2, 5])) {
        throw new Error('musl 1.2.5 or newer is required by the pinned Sharp binary');
      }
    } else {
      throw new Error('Linux x64 libc family could not be established safely');
    }
  }
}

module.exports = { assertStageRuntimeCompatible };
