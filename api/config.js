'use strict';
/**
 * Tells the browser which AI tools are configured. Never returns the keys themselves.
 */
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    accessRequired: Boolean(process.env.APP_ACCESS_CODE),
    tools: {
      removeBg: Boolean(process.env.REMOVE_BG_API_KEY),
      upscale: Boolean(process.env.STABILITY_API_KEY),
      replace: Boolean(process.env.STABILITY_API_KEY),
      suggest: Boolean(process.env.ANTHROPIC_API_KEY),
    },
  });
};
