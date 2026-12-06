# MindHerbs AI Studio

A browser image editor with AI-powered tools. The editor runs entirely in the browser; the AI tools call small serverless functions that hold your API keys, so the keys never reach visitors.

## What it does

| Tool | How it works | Needs |
| --- | --- | --- |
| Auto-enhance | Reads the histogram and sets light, color and sharpness | nothing (runs in the browser) |
| Smart suggest | Claude looks at the photo and sets the sliders | `ANTHROPIC_API_KEY` |
| Remove background | remove.bg returns a matte, applied to your full-resolution image | `REMOVE_BG_API_KEY` |
| Upscale 4x | Stability AI Fast Upscaler | `STABILITY_API_KEY` |
| Change an object | Stability AI search-and-replace / search-and-recolor | `STABILITY_API_KEY` |

Also included: exposure, contrast, highlights, shadows, warmth, tint, saturation, black and white, fade, sharpen and vignette sliders; nine looks; crop (Shorts 9:16, thumbnail 16:9, square, and more), rotate, flip, resize; solid or gradient backdrops; undo/redo; hold-to-compare; PNG, JPEG and WebP export.

Tools whose key is missing show "Needs ..." in the panel, and everything else keeps working.

## Run it locally (VS Code)

Requires Node 20 or newer. There are no dependencies to install.

```bash
cp .env.example .env      # then paste your keys into .env
npm run dev               # runs at http://localhost:3000
```

Open the folder in VS Code and run `npm run dev` in the integrated terminal. API changes are picked up on the next request; refresh the browser for front-end changes.

## Get your API keys

- **remove.bg**: https://www.remove.bg/api
- **Stability AI**: https://platform.stability.ai/account/keys
- **Anthropic**: https://console.anthropic.com/settings/keys

You can start with just one. Each provider bills its own credits.

### Free or nearly free

Offers change, so check each provider's page before relying on them.

- **remove.bg**: the free plan includes 50 low-resolution (up to 0.25 MP) API calls per month. The studio applies the returned cutout to your full-resolution image, so the free calls still give a full-size result.
- **Stability AI**: new accounts have received a small batch of free credits (about 25 when signing up with Google). After that you buy credits; Fast Upscale costs 2 credits and Search and Replace costs 5.
- **Anthropic**: there is no ongoing free tier. New Console accounts could claim a one-time $5 test credit with phone verification. Smart suggest uses very little of it per photo.

## Push to GitHub

Create an empty repository on GitHub first, then in the project folder:

```bash
git init
git add .
git commit -m "MindHerbs AI Studio"
git branch -M main
git remote add origin https://github.com/YOUR-USER/mindherbs-ai-studio.git
git push -u origin main
```

`.gitignore` already excludes `.env`, so your keys stay on your machine.

## Deploy on Vercel

1. In Vercel choose **Add New > Project** and import the GitHub repository.
2. Leave the framework preset as **Other**. No build command is needed.
3. Under **Environment Variables**, add the same names as in `.env.example`.
4. Click **Deploy**. Later pushes to `main` redeploy automatically.

If you add or change a variable after the first deploy, redeploy for it to take effect.

### Protect your credits

A public site with live API keys lets anyone spend your credits. Set `APP_ACCESS_CODE` in Vercel. Visitors then enter the code once (key icon in the top bar) before any AI tool will run. Choosing a long random value is enough.

## Limits to know about

- **Vercel body limit (4.5 MB).** Images are resized in the browser before they are sent: up to 1536 px on the long side for most tools.
- **Upscale** sends a copy of up to about 0.4 megapixels so the 4x result fits in one response. It is best for small images and video frames; for a large photo, the result is a cleaner version at a moderate size rather than a huge one.
- **Transparency**: Upscale and Change an object flatten transparent areas to white. Run them before Remove background.
- **Processing order**: AI tools act on the current pixels. Slider adjustments and the backdrop stay editable on top and are applied on export.
- Images larger than 4096 px on the long side are reduced when opened.
- The Hobby plan gives functions up to 60 seconds, which `vercel.json` already requests.

## Project layout

```
public/            the editor (index.html, styles.css, app.js)
api/               serverless functions (one file per AI tool)
api/_lib.js        shared checks: access code, key check, image parsing, errors
dev-server.js      local server that mimics Vercel (no dependencies)
vercel.json        output directory, function timeout, security headers
.env.example       the environment variables to set
```

To add another AI tool: create `api/your-tool.js` using the `route()` wrapper from `_lib.js`, add its key to `api/config.js`, then add a card in `public/index.html` and a function in `public/app.js`.
# MindHerbs-AI-Studio
