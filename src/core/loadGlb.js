import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
// In a built game every .glb has a gzipped twin (<name>.glb.gz, made by scripts/vite-fast-assets.mjs):
// a quarter of the download for the rigged characters. The dev server only has the plain files.
const GZ = !!import.meta.env?.PROD;

/** The file's bytes, inflated if they're gzip (the magic number says so, whatever the server did). */
async function inflate(buf) {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === 'function') {
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js'); // (Safari before 16.4)
  return gunzipSync(new Uint8Array(buf)).buffer;
}

/** Starts with the binary glTF magic, "glTF". */
const isGlb = (buf) => buf.byteLength >= 12 && new DataView(buf).getUint32(0, true) === 0x46546c67;

async function fetchBytes(url, priority) {
  const res = await fetch(url, priority ? { priority } : undefined);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.arrayBuffer();
}

/**
 * Loads a .glb like GLTFLoader.loadAsync, but from its gzipped twin in a built game (falling back
 * to the plain file if the twin is missing). `priority` is fetch()'s: 'high' for what the loading
 * screen waits on first.
 * @param {string} url
 * @param {{ priority?: 'high' | 'low' | 'auto' }} [opts]
 */
export async function loadGlb(url, { priority } = {}) {
  if (!GZ || /^(blob:|data:|https?:)/.test(url)) return loader.loadAsync(url); // (dev server, tests)
  let buf = null;
  try {
    buf = await inflate(await fetchBytes(`${url}.gz`, priority));
    if (!isGlb(buf)) buf = null; // (a server's "page not found" page, say)
  } catch {
    // no twin (a file added after the build?): the plain one below
  }
  buf ||= await inflate(await fetchBytes(url, priority));
  return loader.parseAsync(buf, url.slice(0, url.lastIndexOf('/') + 1));
}
