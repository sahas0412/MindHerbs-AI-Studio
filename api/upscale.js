'use strict';
/**
 * 4x upscale via Stability AI "Fast Upscaler".
 * Input must be 32-1536 px per side and at most ~1 megapixel; the browser prepares that.
 */
const { route, parseImage, upstreamError, sendImage } = require('./_lib');

module.exports = route({ keyEnv: 'STABILITY_API_KEY', label: 'Upscaling' }, async (req, res, key) => {
  const { buffer, mime, ext } = parseImage(req.body && req.body.image);

  const form = new FormData();
  form.append('image', new Blob([buffer], { type: mime }), `image.${ext}`);
  form.append('output_format', 'jpeg'); // keeps the response under Vercel's 4.5 MB limit

  const upstream = await fetch('https://api.stability.ai/v2beta/stable-image/upscale/fast', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, Accept: 'image/*' },
    body: form,
  });
  if (!upstream.ok) throw await upstreamError('Stability AI', upstream);

  sendImage(res, Buffer.from(await upstream.arrayBuffer()), upstream.headers.get('content-type') || 'image/jpeg');
});
