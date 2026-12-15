import * as THREE from 'three';

/**
 * Street lamps at night. Real lights for hundreds of lamps would be far too slow, so each lamp
 * gets a warm pool of light on the ground under its lantern and a soft glow round the lantern
 * itself, all drawn at once (one instanced mesh, one point cloud), fading in as the lanterns
 * light (props.js lampLight). set(k): 0 (off, by day) … 1 (full night).
 */

/** Where each kind's lantern is, in its own frame (props.js builders: models face -z). */
const LANTERN = { lamp: { y: 5.93, z: -1.16, pool: 7.5 }, park_lamp: { y: 4.95, z: -0.5, pool: 5.5 } };

function radial(stops) {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const [at, a] of stops) g.addColorStop(at, `rgba(255,255,255,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildLampGlow(world, scene) {
  const lamps = (world.lamps || []).filter((p) => LANTERN[p.kind]);
  const group = new THREE.Group();
  group.name = 'lamp-glow';
  group.visible = false;
  if (!lamps.length) { scene.add(group); return { group, set() {} }; }

  // pools of light on the ground
  const poolMat = new THREE.MeshBasicMaterial({
    map: radial([[0, 1], [0.35, 0.55], [0.7, 0.15], [1, 0]]), color: '#ffcf8f', transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(plane, poolMat, lamps.length);
  const m = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const heads = new Float32Array(lamps.length * 3);
  lamps.forEach((p, i) => {
    const L = LANTERN[p.kind], c = Math.cos(p.rot || 0), sn = Math.sin(p.rot || 0);
    const x = p.x + L.z * sn, z = p.z + L.z * c; // (the lantern hangs out over the road)
    const y = world.heightAt(x, z);
    m.compose(pos.set(x, y + 0.04, z), q, s.set(L.pool, 1, L.pool));
    pools.setMatrixAt(i, m);
    heads[i * 3] = x; heads[i * 3 + 1] = world.heightAt(p.x, p.z) + L.y - 0.08; heads[i * 3 + 2] = z;
  });
  pools.computeBoundingSphere();
  pools.renderOrder = 2;
  pools.frustumCulled = false; // (spread over the whole map: one bounding sphere would cull it wrongly)

  // a glow round each lantern
  const pts = new THREE.BufferGeometry();
  pts.setAttribute('position', new THREE.BufferAttribute(heads, 3));
  const glowMat = new THREE.PointsMaterial({
    map: radial([[0, 1], [0.2, 0.6], [0.5, 0.12], [1, 0]]), color: '#ffe2b0', size: 2.2, sizeAttenuation: true,
    transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const glow = new THREE.Points(pts, glowMat);
  glow.frustumCulled = false;
  group.add(pools, glow);
  scene.add(group);

  return {
    group,
    count: lamps.length,
    set(k) {
      group.visible = k > 0.01;
      poolMat.opacity = 0.42 * k;
      glowMat.opacity = 0.9 * k;
    },
  };
}
