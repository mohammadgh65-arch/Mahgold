'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getClientIp, getPassengerHeaderDiagnostics, PASSENGER_CLIENT_IP_HEADER } = require('./client-ip');

test('uses the Passenger client address only when explicitly enabled', () => {
  const req = {
    headers: { [PASSENGER_CLIENT_IP_HEADER]: '203.0.113.42', 'x-forwarded-for': '198.51.100.8' },
    socket: { remoteAddress: '127.0.0.1' }
  };
  assert.equal(getClientIp(req, { trustPassengerHeader: true }), '203.0.113.42');
  assert.equal(getClientIp(req, { trustPassengerHeader: false }), '127.0.0.1');
});

test('ignores X-Forwarded-For and Express-derived req.ip', () => {
  const req = {
    ip: '198.51.100.77',
    headers: { 'x-forwarded-for': '198.51.100.8, 203.0.113.9' },
    socket: { remoteAddress: '127.0.0.1' }
  };
  assert.equal(getClientIp(req), '127.0.0.1');
});

test('rejects malformed, empty, and multi-valued Passenger headers', () => {
  for (const header of ['not-an-ip', '', '203.0.113.1, 198.51.100.2', ['203.0.113.1']]) {
    const req = { headers: { [PASSENGER_CLIENT_IP_HEADER]: header }, socket: { remoteAddress: '127.0.0.1' } };
    assert.equal(getClientIp(req, { trustPassengerHeader: true }), '127.0.0.1');
  }
});

test('returns unknown rather than trusting forwarding headers when no socket peer exists', () => {
  const req = { headers: { 'x-forwarded-for': '203.0.113.7' } };
  assert.equal(getClientIp(req, { trustPassengerHeader: false }), 'unknown');
});

test('accepts valid IPv4 and IPv6 socket peers', () => {
  assert.equal(getClientIp({ socket: { remoteAddress: '192.0.2.10' } }), '192.0.2.10');
  assert.equal(getClientIp({ socket: { remoteAddress: '2001:db8::1' } }), '2001:db8::1');
});

test('Passenger diagnostics expose only booleans and validate header shape', () => {
  assert.deepEqual(getPassengerHeaderDiagnostics({
    headers: { [PASSENGER_CLIENT_IP_HEADER]: '203.0.113.42' },
    socket: { remoteAddress: '127.0.0.1' }
  }), { passengerHeaderPresent: true, passengerHeaderValid: true, socketPeerPresent: true });
  assert.deepEqual(getPassengerHeaderDiagnostics({
    headers: { [PASSENGER_CLIENT_IP_HEADER]: 'spoofed, value' },
    socket: { remoteAddress: '127.0.0.1' }
  }), { passengerHeaderPresent: true, passengerHeaderValid: false, socketPeerPresent: true });
  assert.deepEqual(getPassengerHeaderDiagnostics({ headers: {}, socket: {} }), {
    passengerHeaderPresent: false, passengerHeaderValid: false, socketPeerPresent: false
  });
});
