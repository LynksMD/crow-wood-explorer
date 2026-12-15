/**
 * Story Mode isn't on the playtest site yet: its missions, the pavilion climb and the PCSOs are
 * being built up as a vault of features until Paddy says it's ready. They're on in the dev server
 * (npm run dev) and in a build made with VITE_STORY=1 (`VITE_STORY=1 npx vite build`, what
 * tools/perf/storytest.mjs needs); a normal build (the site) keeps Story Mode "Coming soon" and
 * the drainpipe can't be climbed.
 */
export const STORY_ON = !!(import.meta.env?.DEV || import.meta.env?.VITE_STORY === '1');
