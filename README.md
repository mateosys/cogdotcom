# Coven of Guilt — covenofguilt.com

The official website for **Coven of Guilt**. Built with [Astro](https://astro.build) and Tailwind CSS, and deployed as static assets on Cloudflare Workers, with a small Worker and D1 database for the guestbook.

## Pages

| Route      | File                       | What it is                                   |
| ---------- | -------------------------- | -------------------------------------------- |
| `/`        | `src/pages/index.astro`    | Home page                                    |
| `/latest`  | `src/pages/latest.astro`   | Latest music (Spotify embeds, audio player)  |
| `/music`   | `src/pages/music.astro`    | Links to Bandcamp, Spotify and Apple Music   |
| `/photos`  | `src/pages/photos.astro`   | Photo gallery                                |
| `/riders`  | `src/pages/riders.astro`   | Tech riders (PDFs in `public/rider/`)        |
| `/guestbook` | `src/pages/guestbook.astro` | Guestbook (`/guestbook-admin` is for moderating) |
| `/systems` | `src/pages/systems.astro`  | Showcase of the `cog` components             |
| `/blog`    | `src/pages/blog/`          | Posts from `src/content/blog/`               |

## Getting started

Requires Node `>=22.23.4`.

```sh
npm install
npx astro dev --background   # start the dev server in the background
npx astro dev status         # check if it's running
npx astro dev logs           # view server output
npx astro dev stop           # stop it
```

## Commands

| Command           | Action                                          |
| ----------------- | ----------------------------------------------- |
| `npm run dev`     | Start the dev server (foreground)               |
| `npm run dev:api` | Run the guestbook API locally                    |
| `npm run build`   | Build the site to `./dist/`                     |
| `npm run preview` | Preview the production build locally            |
| `npm run deploy`  | Deploy `./dist/` to Cloudflare with Wrangler    |

Run `npm run build` before `npm run deploy`. The Wrangler config is in `wrangler.json`.

## Guestbook

The API is in `worker/index.ts` and entries are stored in a Cloudflare D1 database.

**Running it locally:** put `ADMIN_TOKEN=anything` in a `.dev.vars` file, then:

```sh
npm run build                                                    # the API needs ./dist to exist
npx wrangler d1 migrations apply cogdotcom-guestbook --local     # first time only
npm run dev:api                                                  # leave running next to astro dev
```

**First deploy:**

```sh
npx wrangler login
npx wrangler d1 create cogdotcom-guestbook     # add the database_id it prints to "DB" in wrangler.json
npx wrangler d1 migrations apply cogdotcom-guestbook --remote
npm run build
npm run deploy
npx wrangler secret put ADMIN_TOKEN            # the /guestbook-admin password: make it long and random
```

**Moderating:** open `/guestbook-admin` and enter the password. New entries stay hidden until approved. To publish them immediately, set `REQUIRE_APPROVAL` to `"false"` in `wrangler.json` and deploy.

## Project structure

```
migrations/     database tables for the guestbook
worker/         guestbook API
public/
  audio/        audio files used by the Player
  photos/       images served as-is
  rider/        tech rider PDFs
src/
  assets/
    fonts/      EB Garamond, Jacquard 24, Coral Pixels
    photos/     images optimized by astro:assets
  components/
    cog/        band-styled UI components (see below)
  content/blog/ Markdown/MDX blog posts
  layouts/
  pages/        each file is a route
  styles/
    global.css
    cog.css     theme styles for the cog components
  consts.ts     site title, description, band name and members
```

## `cog` components

These are in `src/components/cog/`.

- **`Player`**: an audio player with an analog gauge whose needle moves with the music. Props: `tracks: { title, src, note? }[]`, `label?`.
- **`DitherImage`**: renders an image or a looping video (`.mp4`/`.webm`/`.mov`) with a dither effect. To use a GIF, convert it to `.mp4` first with `node scripts/gif-to-mp4.mjs public/photos/clip.gif` (any OS, needs ffmpeg), or on a Mac without ffmpeg, `swift scripts/gif-to-mp4.swift public/photos/clip.gif`. Props: `src`, `alt`, `mode?: 'bayer' | 'floyd'`, `dot?`, `dark?`, `light?`, `contrast?`, `reveal?`.
- **`SpotifyEmbed`**: takes a normal Spotify share link and embeds it. Props: `url`, `frame?: 'plate' | 'dither' | 'bone' | 'panel'`, `compact?`, `title?`.
- **`Frame`**: a decorative border. Props: `variant?: 'dither' | 'plate' | 'bone' | 'panel' | 'image'`, `size?`, `rivets?`, `image?`, `slice?`.
- **`Divider`**: a horizontal rule. Props: `variant?: 'dither' | 'fade' | 'blood' | 'pipe' | 'rivets'`, `color?`.

All of them also accept `class`.

## Editing site info

The site title, description, band name and members are set in `src/consts.ts`. The site URL (used for the sitemap and RSS) is set in `astro.config.mjs`.
