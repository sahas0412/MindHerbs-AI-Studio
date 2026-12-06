'use strict';
/**
 * Smart suggest: Claude looks at the photo and proposes slider values.
 * Returns { ok, summary, adjustments: { exposure, contrast, ... } } with every value clamped.
 */
const { route, parseImage, httpError, upstreamError } = require('./_lib');

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const RANGES = {
  exposure: [-100, 100],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  warmth: [-100, 100],
  tint: [-100, 100],
  saturation: [-100, 100],
  mono: [0, 100],
  fade: [0, 100],
  sharpen: [0, 100],
  vignette: [0, 100],
};

const PROMPT = `You are the retouching assistant inside a photo editor used for social media content, including stills from live music performance videos.
Look at the image and choose slider settings that make it look polished and natural. Fix real problems (too dark, flat, color cast, soft) and keep the mood of the scene. Prefer small, tasteful moves.

Sliders and ranges (0 means no change):
exposure -100..100, contrast -100..100, highlights -100..100, shadows -100..100, warmth -100..100 (positive is warmer), tint -100..100 (positive is magenta, negative is green), saturation -100..100, mono 0..100 (black and white amount), fade 0..100, sharpen 0..100, vignette 0..100.

Reply with JSON only, no markdown, in exactly this shape:
{"summary":"one plain sentence, under 30 words, describing what you changed and why","adjustments":{"exposure":0,"contrast":0,"highlights":0,"shadows":0,"warmth":0,"tint":0,"saturation":0,"mono":0,"fade":0,"sharpen":0,"vignette":0}}`;

module.exports = route({ keyEnv: 'ANTHROPIC_API_KEY', label: 'Smart suggest' }, async (req, res, key) => {
  const { buffer, mime } = parseImage(req.body && req.body.image);

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 500,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mime, data: buffer.toString('base64') } },
            { type: 'text', text: PROMPT },
          ],
        },
      ],
    }),
  });
  if (!upstream.ok) throw await upstreamError('Anthropic', upstream);

  const data = await upstream.json();
  const text = ((data.content || []).find((b) => b.type === 'text') || {}).text || '';
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) throw httpError(502, 'The AI reply could not be read. Try again.');

  let parsed;
  try {
    parsed = JSON.parse(match[0]);
  } catch (_) {
    throw httpError(502, 'The AI reply could not be read. Try again.');
  }

  const adjustments = {};
  for (const [name, [min, max]] of Object.entries(RANGES)) {
    const n = Number(parsed.adjustments && parsed.adjustments[name]);
    adjustments[name] = Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : 0;
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.slice(0, 240) : '';

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, summary, adjustments });
});
