'use strict';

const tls = require('node:tls');

class SmtpDeliveryError extends Error {
  constructor(code) {
    super(code);
    this.name = 'SmtpDeliveryError';
    this.code = code;
  }
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value);
}

function createSmtpMailer({
  host,
  port = 465,
  secure = true,
  user,
  pass,
  from,
  connect = tls.connect,
  timeoutMs = 10000
} = {}) {
  if (typeof host !== 'string' || !host.trim() ||
      !Number.isInteger(port) || port !== 465 ||
      secure !== true ||
      !validEmail(user) || typeof pass !== 'string' || !pass ||
      !validEmail(from)) {
    throw new Error('SMTP_HOST, SMTP_PORT=465, SMTP_SECURE=true, SMTP_USER, SMTP_PASSWORD and MAHGOLD_EMAIL_FROM are required');
  }
  if (typeof connect !== 'function') throw new Error('SMTP TLS connector is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    throw new Error('SMTP timeout must be between 1000 and 30000 ms');
  }

  async function send({ to, code, expiresInSeconds, kind }) {
    if (!validEmail(to) || typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        !Number.isInteger(expiresInSeconds) || expiresInSeconds < 30 || expiresInSeconds > 900) {
      throw new SmtpDeliveryError('invalid_otp_email_request');
    }

    const minutes = Math.ceil(expiresInSeconds / 60);
    const subject = kind === 'admin' ? 'کد ورود پنل مدیریت مه‌گلد' : 'کد ورود مه‌گلد';
    const text = 'کد یک‌بارمصرف شما: ' + code + '\nاین کد تا ' + minutes +
      ' دقیقه معتبر است. اگر این درخواست را انجام نداده‌اید، این پیام را نادیده بگیرید.';
    const html = '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:2">' +
      '<h2>مه‌گلد</h2><p>کد یک‌بارمصرف شما:</p>' +
      '<p style="font-size:28px;font-weight:bold;letter-spacing:6px">' + code + '</p>' +
      '<p>این کد تا ' + minutes + ' دقیقه معتبر است. اگر این درخواست را انجام نداده‌اید، این پیام را نادیده بگیرید.</p></div>';

    let socket;
    let iterator;
    let buffered = '';
    const readLine = async () => {
      while (true) {
        const index = buffered.indexOf('\r\n');
        if (index >= 0) {
          const line = buffered.slice(0, index);
          buffered = buffered.slice(index + 2);
          return line;
        }
        const next = await iterator.next();
        if (next.done) throw new SmtpDeliveryError('smtp_connection_closed');
        buffered += next.value.toString('utf8');
        if (buffered.length > 65536) throw new SmtpDeliveryError('smtp_response_too_large');
      }
    };
    const response = async () => {
      const first = await readLine();
      const match = /^(\d{3})([ -])/.exec(first);
      if (!match) throw new SmtpDeliveryError('smtp_invalid_response');
      const code = Number(match[1]);
      const lines = [first];
      if (match[2] === '-') {
        while (true) {
          if (lines.length >= 20) throw new SmtpDeliveryError('smtp_response_too_large');
          const line = await readLine();
          const continuation = /^(\d{3})([ -])/.exec(line);
          if (!continuation || Number(continuation[1]) !== code) {
            throw new SmtpDeliveryError('smtp_invalid_response');
          }
          lines.push(line);
          if (continuation[2] === ' ') break;
        }
      }
      return { code, lines };
    };
    const expect = async (allowed) => {
      const result = await response();
      if (!allowed.includes(result.code)) throw new SmtpDeliveryError('smtp_server_rejected_request');
      return result;
    };
    const command = async (value, allowed) => {
      socket.write(value + '\r\n');
      return expect(allowed);
    };

    try {
      socket = connect({ host, port, servername: host, rejectUnauthorized: true });
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error('timeout')));
      await new Promise((resolve, reject) => {
        socket.once('secureConnect', resolve);
        socket.once('error', reject);
      });
      iterator = socket[Symbol.asyncIterator]();
      await expect([220]);
      const ehlo = await command('EHLO mah-gold.ir', [250]);
      const supportsPlainAuth = ehlo.lines.some(line =>
        /^250[- ]AUTH(?:=|\s+).*\bPLAIN\b/i.test(line)
      );
      if (!supportsPlainAuth) throw new SmtpDeliveryError('smtp_auth_not_supported');
      await command('AUTH PLAIN ' + Buffer.from('\0' + user + '\0' + pass).toString('base64'), [235]);
      await command('MAIL FROM:<' + from + '>', [250]);
      await command('RCPT TO:<' + to + '>', [250, 251]);
      await command('DATA', [354]);

      const encodedSubject = '=?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=';
      const boundary = 'mahgold-' + Buffer.from(String(Date.now())).toString('hex');
      const body = [
        'From: <' + from + '>',
        'To: <' + to + '>',
        'Subject: ' + encodedSubject,
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="' + boundary + '"',
        '',
        '--' + boundary,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        text,
        '--' + boundary,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        html,
        '--' + boundary + '--',
        ''
      ].join('\r\n').replace(/(^|\r\n)\./g, '$1..');
      socket.write(body + '.\r\n');
      await expect([250]);
      await command('QUIT', [221]);
      return { accepted: true };
    } catch (error) {
      if (error instanceof SmtpDeliveryError) throw error;
      throw new SmtpDeliveryError('smtp_delivery_failed');
    } finally {
      if (socket && !socket.destroyed) socket.end();
    }
  }

  return {
    async sendCustomerOtp({ channel, destination, code, expiresInSeconds }) {
      if (channel !== 'email') throw new SmtpDeliveryError('sms_delivery_not_configured');
      return send({ to: destination, code, expiresInSeconds, kind: 'customer' });
    },
    async sendAdminOtp({ email, code, expiresInSeconds }) {
      return send({ to: email, code, expiresInSeconds, kind: 'admin' });
    }
  };
}


async function probeSmtpTls({
  host,
  port = 465,
  secure = true,
  connect = tls.connect,
  timeoutMs = 10000
} = {}) {
  if (typeof host !== 'string' || !host.trim() ||
      !Number.isInteger(port) || port !== 465 || secure !== true ||
      typeof connect !== 'function' ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    throw new SmtpDeliveryError('smtp_probe_configuration_invalid');
  }

  let socket;
  try {
    socket = connect({ host, port, servername: host, rejectUnauthorized: true });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('timeout')));
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
    if (!socket.authorized) throw new SmtpDeliveryError('smtp_tls_certificate_invalid');

    const greeting = await new Promise((resolve, reject) => {
      socket.once('data', resolve);
      socket.once('error', reject);
    });
    const firstLine = greeting.toString('utf8').split(/\r?\n/, 1)[0];
    if (!/^220(?:[ -])/.test(firstLine)) {
      throw new SmtpDeliveryError('smtp_greeting_invalid');
    }
    return { tls: 'authorized', smtp: 'greeting_received' };
  } catch (error) {
    if (error instanceof SmtpDeliveryError) throw error;
    throw new SmtpDeliveryError('smtp_tls_connection_failed');
  } finally {
    if (socket && !socket.destroyed) socket.destroy();
  }
}

module.exports = { createSmtpMailer, probeSmtpTls, SmtpDeliveryError };
