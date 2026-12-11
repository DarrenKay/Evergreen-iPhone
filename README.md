# Evergreen

This repository is the source of truth for both the Evergreen web planner and the iPhone app. Edit the shared HTML, JavaScript and CSS in `Web/`. Do not edit the published Site's generated files directly.

## Check and prepare a release

Use Node.js 20 or later. No npm install or bundler is needed.

```sh
node --test tests/*.cjs
node scripts/build-web.mjs
```

The build copies the shared assets into the ignored `dist/` folder and records the Git commit in `dist/build-info.json`. For a web release, start from a clean checkout of the intended commit on `main` and verify that `dirty` is false.

## Publish the web planner

The existing Evergreen ChatGPT Site is the deployment destination, not a second source of code. To stage a release directly into the Site checkout, run `node scripts/build-web.mjs --out /path/to/site-checkout/dist`. Preserve its hosting manifest and access policy, publish the staged version, then verify the deployed `build-info.json` when signed in. A push to GitHub alone does not publish the Site.

The planner stores your plan in browser storage. Publishing an update to the existing Site keeps the same origin and does not intentionally clear that storage. The web and iPhone installs do not sync plan data.

## Build for iPhone

Open `Evergreen.xcodeproj` in Xcode and run the Evergreen target. Xcode copies `Web/` directly into the app bundle; it does not use `dist/`.
