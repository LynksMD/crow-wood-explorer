/** Desktop or iPad Safari (WebKit without Chrome, Edge, Firefox or an Android shell). */
export function isSafari(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR\/|Android/.test(ua);
}

/**
 * High's top render scale in Safari (Chrome: 1.75). Safari drew the same frame ~1.5× slower
 * than Chrome on an M4 Air (2026-12-16), and the frame cost follows the pixel count.
 */
export const SAFARI_HIGH_RATIO = 1.5;
