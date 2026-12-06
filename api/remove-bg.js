'use strict';
/**
 * Background removal via remove.bg.
 * We ask for the alpha mask only (channels=alpha). It is small, so it fits Vercel's
 * response limit, and the browser applies it to the full-resolution original.
 */
const { route, parseImage, upstreamError, sendImage } = require('./_lib');

module.exports = route({ keyEnv: 'REMOVE_BG_API_KEY', label: 'Background removal' }, async (req, res, key) => {
  const { buffer, mime, ext } = parseImage(req.body && req.body.image);

  const form = new FormData();
  form.append('image_file', new Blob([buffer], { type: mime }), `image.${ext}`);
  form.append('size', 'auto');
  form.append('channels', 'alpha');
  form.append('format', 'png');

  const upstream = await fetch('https://api.remove.bg/v1.0/removebg', {
    method: 'POST',
    headers: { 'X-Api-Key': key },
    body: form,
  });
  if (!upstream.ok) throw await upstreamError('remove.bg', upstream);

  sendImage(res, Buffer.from(await upstream.arrayBuffer()), 'image/png');
});
