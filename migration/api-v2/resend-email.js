'use strict';

const API_URL = 'https://api.resend.com/emails';

class ResendDeliveryError extends Error {
  constructor(code, status = null) {
    super(code);
    this.name = 'ResendDeliveryError';
    this.code = code;
    this.status = status;
  }
}

function createResendMailer({
  apiKey,
  from,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
} = {}) {
  if (typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_]+$/.test(apiKey)) {
    throw new Error('RESEND_API_KEY is required');
  }
  if (typeof from !== 'string' || from.trim().length < 5 || from.length > 254 ||
      !/^[^\s<>]+@[^\s<>]+\.[^\s<>]+$/.test(from.replace(/^.*<([^>]+)>$/, '$1'))) {
    throw new Error('MAHGOLD_EMAIL_FROM must be a verified sender address');
  }
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30000) {
    throw new Error('timeoutMs must be between 500 and 30000');
  }

  async function send({ to, code, expiresInSeconds, kind }) {
    if (typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        !Number.isInteger(expiresInSeconds) || expiresInSeconds < 30 || expiresInSeconds > 900) {
      throw new ResendDeliveryError('invalid_otp_email_request');
    }

    const subject = kind === 'admin' ? 'کد ورود پنل مدیریت مه‌گلد' : 'کد ورود مه‌گلد';
    const text = 'کد یک‌بارمصرف شما: ' + code + '\nاین کد تا ' +
      Math.ceil(expiresInSeconds / 60) + ' دقیقه معتبر است. اگر این درخواست را انجام نداده‌اید، این پیام را نادیده بگیرید.';
    const html = '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;line-height:2">' +
      '<h2>مه‌گلد</h2><p>کد یک‌بارمصرف شما:</p>' +
      '<p style="font-size:28px;font-weight:bold;letter-spacing:6px">' + code + '</p>' +
      '<p>این کد تا ' + Math.ceil(expiresInSeconds / 60) +
      ' دقیقه معتبر است. اگر این درخواست را انجام نداده‌اید، این پیام را نادیده بگیرید.</p></div>';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(API_URL, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ from, to: [to], subject, text, html }),
        signal: controller.signal
      });
      if (!response || !response.ok) {
        throw new ResendDeliveryError(
          response && response.status === 401 ? 'resend_authentication_failed' : 'resend_http_error',
          response ? response.status : null
        );
      }
      return { accepted: true };
    } catch (error) {
      if (error instanceof ResendDeliveryError) throw error;
      if (error && error.name === 'AbortError') throw new ResendDeliveryError('resend_timeout');
      throw new ResendDeliveryError('resend_network_error');
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    async sendCustomerOtp({ channel, destination, code, expiresInSeconds }) {
      if (channel !== 'email') throw new ResendDeliveryError('sms_delivery_not_configured');
      return send({ to: destination, code, expiresInSeconds, kind: 'customer' });
    },
    async sendAdminOtp({ email, code, expiresInSeconds }) {
      return send({ to: email, code, expiresInSeconds, kind: 'admin' });
    }
  };
}

module.exports = { createResendMailer, ResendDeliveryError, API_URL };
