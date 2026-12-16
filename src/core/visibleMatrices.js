import { Object3D } from 'three';

const baseUpdate = Object3D.prototype.updateMatrixWorld;

/**
 * The scene's world matrices, as three.js' scene.updateMatrixWorld() would compute them, but
 * without walking into hidden subtrees (the off-duty PCSOs and keeper, the shop and pub
 * interiors, Day/Night's night-only props: ~400 objects that recomputed their matrices every
 * frame) or subtrees marked `matrixWorldAutoUpdate = false` (the static world, ~1,000).
 * A hidden object skipped under a parent that moved is flagged, so it catches up the frame it's
 * shown. Code that reads a hidden object's matrixWorld must call updateWorldMatrix() first
 * (getWorldPosition and friends already do).
 *
 * Classes that override updateMatrixWorld do more than set matrixWorld, so they get their own:
 * a SkinnedMesh refreshes its bindMatrixInverse there (skipped, every character was drawn at
 * twice its position, far off the map: issue 98), a Camera its matrixWorldInverse, a
 * PositionalAudio its panner. Those are leaves or near it, so their subtrees aren't trimmed.
 */
export function updateVisibleMatrices(o, parentMoved = false) {
  if (o.updateMatrixWorld !== baseUpdate) {
    o.updateMatrixWorld(parentMoved);
    return;
  }
  if (o.matrixAutoUpdate) o.updateMatrix();
  let moved = parentMoved;
  if (o.matrixWorldNeedsUpdate || parentMoved) {
    if (o.parent === null) o.matrixWorld.copy(o.matrix);
    else o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    o.matrixWorldNeedsUpdate = false;
    moved = true;
  }
  const c = o.children;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch.matrixWorldAutoUpdate !== true) continue;
    if (ch.visible) updateVisibleMatrices(ch, moved);
    else if (moved) ch.matrixWorldNeedsUpdate = true;
  }
}
