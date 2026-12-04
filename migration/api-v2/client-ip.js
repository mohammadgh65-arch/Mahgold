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

module.exports = { getClientIp, PASSENGER_CLIENT_IP_HEADER };
