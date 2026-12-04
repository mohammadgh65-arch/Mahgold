'use strict';

const net = require('node:net');

const PASSENGER_CLIENT_IP_HEADER = '!~passenger-client-address';

/**
 * Resolve a client IP without trusting user-controlled forwarding headers.
 * Passenger's !~Passenger-Client-Address header is accepted only when the
 * operator explicitly enables MAHGOLD_TRUST_PASSENGER_IP_HEADER=1 after
 * verifying the Stage app is reached through Passenger. Otherwise, use the
 * direct socket peer. X-Forwarded-For and Express req.ip are ignored.
 */
function getPassengerHeaderDiagnostics(req) {
  const headers = req && req.headers;
  const header = headers && headers[PASSENGER_CLIENT_IP_HEADER];
  const peer = req && req.socket && req.socket.remoteAddress;
  return {
    passengerHeaderPresent: header !== undefined && header !== null,
    passengerHeaderValid: typeof header === 'string' && net.isIP(header.trim()) !== 0,
    socketPeerPresent: typeof peer === 'string' && net.isIP(peer) !== 0
  };
}

function getClientIp(req, options = {}) {
  const trustPassengerHeader = options.trustPassengerHeader === true ||
    (options.trustPassengerHeader !== false &&
      process.env.MAHGOLD_TRUST_PASSENGER_IP_HEADER === '1');

  if (trustPassengerHeader) {
    const candidate = req && req.headers && req.headers[PASSENGER_CLIENT_IP_HEADER];
    if (typeof candidate === 'string') {
      const address = candidate.trim();
      if (net.isIP(address)) return address;
    }
  }

  const peer = req && req.socket && req.socket.remoteAddress;
  return typeof peer === 'string' && net.isIP(peer) ? peer : 'unknown';
}

module.exports = { getClientIp, getPassengerHeaderDiagnostics, PASSENGER_CLIENT_IP_HEADER };
