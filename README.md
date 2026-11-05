# Campus Club

A responsive landing site for a tech networking and collaboration community.

## Pages
Home, The Dream (About), Trust, Changelog, Login, Signup, and password recovery design.

## Change the name or videos
Edit `dist/site-config.js`. The platform name is used across all pages. Set the four video paths to MP4 URLs or paths such as `/videos/hero.mp4`; put your files in `dist/videos/`.
Video changes are made in the source configuration and published through GitHub. The public website has no video editor or upload controls.

## Run locally
Run `python -m http.server 4173 --directory dist` and open http://localhost:4173.

## Deploy on Vercel

Import this repository with the Root Directory left blank (repository root). The root `vercel.json` selects the Other framework preset, skips installation and building, and serves `dist/`. No `package.json` or npm build command is required. `dist/index.html` is the homepage; the other pages have their own `index.html` files.

## Implementation
Readable vanilla HTML, CSS, and JavaScript. Main files: `dist/club.js`, `dist/club.css`, `dist/site-config.js`.
The retro visual assets from the previous reference are retained. The new pages use their own application code.

## Scope
Login, signup, and password recovery are frontend designs with validation. They do not create accounts, send email, persist credentials, or authenticate users. Profiles, projects, and events are illustrative product previews. A real authentication provider and community backend must be connected before launching accounts.
