'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const bridgeFiles = [
  path.resolve(__dirname, '../../customer-auth-bridge.js'),
  path.resolve(__dirname, 'customer-auth-bridge.js')
];

for (const file of bridgeFiles) {
  test('customer auth bridge remains inert by default: ' + path.relative(process.cwd(), file), () => {
    const source = fs.readFileSync(file, 'utf8');
    const document = new Proxy({}, {
      get() {
        throw new Error('disabled bridge must not inspect or mutate the document');
      }
    });
    const context = {
      window: { MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED: false },
      document,
      fetch() {
        throw new Error('disabled bridge must not make network requests');
      }
    };

    assert.doesNotThrow(() => vm.runInNewContext(source, context, { filename: file }));
  });
  test('customer OTP bridge includes animated six-digit input states: ' + path.relative(process.cwd(), file), () => {
    const source = fs.readFileSync(file, 'utf8');
    assert.match(source, /mahgold-otp-shell/);
    assert.match(source, /mahgoldOtpShake/);
    assert.match(source, /mahgoldOtpSuccess/);
    assert.match(source, /prefers-reduced-motion/);
    assert.ok(source.includes("animateOtpState('success')"));
    assert.ok(source.includes("animateOtpState('error')"));
  });

}
