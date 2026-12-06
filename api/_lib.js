'use strict';
/**
 * Shared helpers for the serverless API routes.
 * Files starting with "_" are not exposed as endpoints by Vercel.
 */
const crypto = require('crypto');

const MAX_IMAGE_BYTES = 4 * 1000 * 1000; // Vercel request bodies are capped at ~4.5 MB

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function fail(res, status, message, code) {
  res.status(status).json({ ok: false, error: message, code: code || undefined });
}

/** Optional shared access code so strangers can't spend your API credits. */
function checkAccess(req) {
  const required = process.env.APP_ACCESS_CODE;
  if (!required) return true;
  const given = Buffer.from(String(req.headers['x-access-code'] || ''));
  const wanted = Buffer.from(required);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

/**
 * Wraps a handler with: POST-only, access code, API key check and error handling.
 * handler(req, res, apiKey)
 */
function route({ keyEnv, label }, handler) {
  return async function (req, res) {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return fail(res, 405, 'Use POST.');
      }
      if (!checkAccess(req)) {
        return fail(res, 401, 'The access code is missing or wrong.', 'ACCESS_DENIED');
      }
      const key = process.env[keyEnv];
      if (!key) {
        return fail(res, 501, `${label} is not set up yet. Add ${keyEnv} to your environment variables.`, 'NO_KEY');
      }
      await handler(req, res, key);
    } catch (err) {
      console.error(`[${label}]`, err);
      if (!err.publicMessage && err instanceof TypeError) {
        // fetch() itself failed: DNS, network or TLS problem reaching the provider
        return fail(res, 502, 'The server could not reach the AI provider. Try again in a moment.', 'UNREACHABLE');
      }
      fail(res, err.status || 500, err.publicMessage || 'Something went wrong on the server. Try again.', err.code);
    }
  };
}

/** Turns "data:image/jpeg;base64,...." into { buffer, mime, ext }. */
function parseImage(value) {
  if (typeof value !== 'string' || !value) throw httpError(400, 'No image was received.');
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
  if (!m) throw httpError(400, 'The image must be a PNG, JPEG or WebP.');
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length) throw httpError(400, 'The image is empty.');
  if (buffer.length > MAX_IMAGE_BYTES) throw httpError(413, 'The image is too large. Try a smaller one.');
  const ext = m[1] === 'image/jpeg' ? 'jpg' : m[1].split('/')[1];
  return { buffer, mime: m[1], ext };
}

function cleanText(value, max, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw httpError(400, `Please fill in "${field}".`);
  return text.slice(0, max);
}

/** Maps an upstream provider failure to a readable message. */
async function upstreamError(provider, response) {
  let detail = '';
  try {
    const text = await response.text();
    try {
      const j = JSON.parse(text);
      detail =
        (j.errors && (j.errors[0].title || j.errors[0].message || j.errors[0])) ||
        (j.error && (j.error.message || j.error)) ||
        j.message ||
        j.name ||
        '';
    } catch (_) {
      detail = text.slice(0, 160);
    }
  } catch (_) {}
  detail = typeof detail === 'string' ? detail : JSON.stringify(detail);

  const s = response.status;
  if (s === 401 || s === 403) {
    return httpError(502, `${provider} rejected the API key. Check that it is correct and active.`, 'BAD_KEY');
  }
  if (s === 402) {
    return httpError(402, `${provider} says the account is out of credits.`, 'NO_CREDITS');
  }
  if (s === 429) {
    return httpError(429, `${provider} is rate limiting requests. Wait a moment and retry.`, 'RATE_LIMIT');
  }
  return httpError(502, `${provider} could not process this image${detail ? `: ${detail}` : '.'}`, 'UPSTREAM');
}

/** Sends binary image data back to the browser. */
function sendImage(res, buffer, mime) {
  res.setHeader('Content-Type', mime || 'image/png');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(buffer);
}

module.exports = { route, parseImage, cleanText, httpError, upstreamError, sendImage, fail };
