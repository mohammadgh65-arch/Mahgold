'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const requiredFiles = ['index.html', 'site-content-bridge.js', 'grok_1797455465675.jpg'];

for (const file of requiredFiles) {
  const source = path.join(root, file);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error('Required storefront asset is missing: ' + file);
  }
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const file of requiredFiles) {
  fs.copyFileSync(path.join(root, file), path.join(output, file));
}

console.log('Mahgold standalone storefront assets copied to dist/.');
