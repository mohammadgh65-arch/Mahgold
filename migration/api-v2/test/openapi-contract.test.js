'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const spec = read('openapi.yaml');
const app = read('app.js');

function routePaths(source, prefix = '') {
  return [...source.matchAll(/router\.(get|post|put|patch|delete)\((['"])([^'"]+)\2/g)]
    .map(match => ({ method: match[1].toUpperCase(), path: prefix + match[3] }));
}

test('OpenAPI YAML parses as a single valid document', () => {
  const ruby = [
    'require "yaml"',
    'doc = YAML.load_file(ARGV.fetch(0))',
    'raise "OpenAPI version must be 3.1.0" unless doc["openapi"] == "3.1.0"',
    'raise "paths must be an object" unless doc["paths"].is_a?(Hash)',
    'operation_ids = []',
    'doc["paths"].each do |path, item|',
    '  item.each do |method, operation|',
    '    next unless %w[get post put patch delete options head trace].include?(method)',
    '    raise "missing operationId for #{method.upcase} #{path}" unless operation["operationId"].is_a?(String)',
    '    raise "missing responses for #{method.upcase} #{path}" unless operation["responses"].is_a?(Hash)',
    '    operation_ids << operation["operationId"]',
    '  end',
    'end',
    'raise "duplicate operationId" unless operation_ids.uniq.length == operation_ids.length',
    'walk = lambda do |node|',
    '  if node.is_a?(Hash)',
    '    ref = node["$ref"]',
    '    if ref && ref.start_with?("#/")',
    '      target = ref.delete_prefix("#/").split("/").reduce(doc) { |memo, key| memo.is_a?(Hash) ? memo[key] : nil }',
    '      raise "unresolved reference #{ref}" if target.nil?',
    '    end',
    '    node.each_value { |value| walk.call(value) }',
    '  elsif node.is_a?(Array)',
    '    node.each { |value| walk.call(value) }',
    '  end',
    'end',
    'walk.call(doc)'
  ].join("\n");
  const result = spawnSync('ruby', ['-e', ruby, path.join(root, 'openapi.yaml')], { encoding: 'utf8' });
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stderr || 'Ruby YAML parser rejected openapi.yaml');
});

test('OpenAPI 3.1 draft covers every mounted router operation', () => {
  const sources = [
    ['auth.js', '/api/auth'],
    ['catalog.js', '/api'],
    ['customer-business.js', '/api'],
    ['guest-scope.js', '/api'],
    ['guest-business.js', '/api'],
    ['admin-auth.js', '/api/admin-auth'],
    ['admin-business.js', '/api'],
    ['media-router.js', '/api'],
    ['media-admin-router.js', '/api'],
    ['media-read-router.js', ''],
    ['talasanj-sync.js', '']
  ];
  for (const [file, prefix] of sources) {
    for (const route of routePaths(read(file), prefix)) {
      const openApiPath = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      assert.ok(spec.includes('\n  ' + openApiPath + ':\n'), 'OpenAPI path missing: ' + route.method + ' ' + openApiPath + ' from ' + file);
      const pathStart = spec.indexOf('\n  ' + openApiPath + ':\n');
      const nextPath = spec.indexOf('\n  /', pathStart + 1);
      const pathBlock = spec.slice(pathStart, nextPath < 0 ? undefined : nextPath);
      assert.match(pathBlock, new RegExp('^    ' + route.method.toLowerCase() + ':$', 'm'),
        'OpenAPI operation missing: ' + route.method + ' ' + openApiPath);
    }
  }
  assert.match(spec, /^openapi: 3\.1\.0$/m);
  assert.match(spec, /Payment is disabled/);
  assert.match(app, /app\.use\('\/api', createAdminBusinessRouter/);
});

test('OpenAPI request schemas and sensitive headers are defined and referenced', () => {
  for (const name of [
    'CustomerOtpRequest', 'CustomerOtpVerifyRequest', 'AdminOrderStatusRequest',
    'ManualGoldQuoteRequest', 'ProviderHandoffRequest', 'StoreNameUpdateRequest'
  ]) assert.ok(spec.includes('    ' + name + ':'), 'Missing schema: ' + name);
  for (const name of [
    'CustomerOtpRequest', 'CustomerOtpVerifyRequest', 'AdminOrderStatusRequest',
    'ManualGoldQuoteRequest', 'ProviderHandoffRequest', 'StoreNameUpdateRequest'
  ]) assert.ok(spec.includes('#/components/schemas/' + name), 'Schema is not referenced: ' + name);
  for (const name of [
    'AdminPasswordLoginRequest',
    'AdminMfaEnrollConfirmRequest', 'AdminMfaStepUpRequest',
    'AdminSiteContentUpdateRequest', 'AdminProductSaveRequest',
    'AdminCategorySaveRequest', 'AdminInventoryReconcileRequest'
  ]) {
    assert.ok(spec.includes('    ' + name + ':'), 'Missing schema: ' + name);
    assert.ok(spec.includes('#/components/schemas/' + name), 'Schema is not referenced: ' + name);
  }
  assert.ok(spec.includes('#/components/responses/AdminOrders'));
  assert.ok(spec.includes('#/components/responses/AdminSession'));
  assert.ok(spec.includes('name: X-Admin-Step-Up'));
  assert.ok(spec.includes('recoveryCode'));
  assert.ok(!spec.includes('/api/admin-auth/login/request'));
  assert.ok(!spec.includes('/api/admin-auth/login/verify'));
  assert.ok(spec.includes('payment_failed'));
  const statusSchema = spec.split('    AdminOrderStatusRequest:')[1].split('    ManualGoldQuoteRequest:')[0];
  assert.ok(statusSchema.includes('enum: [pending, awaiting_payment, processing, shipped, completed, cancelled, payment_failed]'));
  assert.ok(!statusSchema.includes('paid'));
  assert.doesNotMatch(spec, /\/api\/(?:payments?|capture)\b/i);
});
