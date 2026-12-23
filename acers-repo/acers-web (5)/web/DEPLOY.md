# Deploy Acers-Fantasy Football (hosted version)

## 1. Database (once, in Supabase)
1. Authentication > Sign In / Providers > turn on **Allow anonymous sign-ins**.
2. SQL Editor > New query > paste all of `schema.sql` > Run.
3. Project Settings > API: make sure the project URL and publishable key match `config.js` (they already do for your project).

## 2. Website (free)
Cloudflare Pages (or Netlify) > create a project > upload this folder as a static site (no build command, output = this folder).
Open the site link, create a game on one device, and join it from another with the invite code.

## 3. Each week
Run `python3 refresh_data.py` here, then re-upload `players.json` and `meta.json`.
