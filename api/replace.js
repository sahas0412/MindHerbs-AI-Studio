'use strict';
/**
 * Text-driven object edits via Stability AI.
 *   mode "replace": swap one thing for another  (search-and-replace)
 *   mode "recolor": change the color of a thing (search-and-recolor)
 */
const { route, parseImage, cleanText, httpError, upstreamError, sendImage } = require('./_lib');

const ENDPOINTS = {
  replace: {
    url: 'https://api.stability.ai/v2beta/stable-image/edit/search-and-replace',
    searchField: 'search_prompt',
  },
  recolor: {
    url: 'https://api.stability.ai/v2beta/stable-image/edit/search-and-recolor',
    searchField: 'select_prompt',
  },
};

module.exports = route({ keyEnv: 'STABILITY_API_KEY', label: 'AI object edit' }, async (req, res, key) => {
  const body = req.body || {};
  const mode = ENDPOINTS[body.mode] ? body.mode : null;
  if (!mode) throw httpError(400, 'Choose "replace" or "recolor".');

  const { buffer, mime, ext } = parseImage(body.image);
  const target = cleanText(body.target, 200, 'What to change');
  const prompt = cleanText(body.prompt, 400, 'Change it to');

  const form = new FormData();
  form.append('image', new Blob([buffer], { type: mime }), `image.${ext}`);
  form.append('prompt', prompt);
  form.append(ENDPOINTS[mode].searchField, target);
  form.append('output_format', 'jpeg');

  const upstream = await fetch(ENDPOINTS[mode].url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, Accept: 'image/*' },
    body: form,
  });
  if (!upstream.ok) throw await upstreamError('Stability AI', upstream);

  sendImage(res, Buffer.from(await upstream.arrayBuffer()), upstream.headers.get('content-type') || 'image/jpeg');
});
