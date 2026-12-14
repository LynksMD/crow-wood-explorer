/**
 * Converts between real-world latitude/longitude and local game coordinates.
 *
 * Game world axes (metres):
 *   +x = east, -z = north, +y = up.  1 unit = 1 metre.
 *
 * An equirectangular projection around the location centre is accurate to a
 * few centimetres over a couple of kilometres, which is all we need.
 */
const EARTH_RADIUS = 6_378_137;
const DEG = Math.PI / 180;

export class Projection {
  constructor(centerLat, centerLon) {
    this.lat0 = centerLat;
    this.lon0 = centerLon;
    this.mPerDegLat = EARTH_RADIUS * DEG;
    this.mPerDegLon = EARTH_RADIUS * DEG * Math.cos(centerLat * DEG);
  }

  /** @returns {{x:number, z:number}} */
  toLocal(lat, lon) {
    return {
      x: (lon - this.lon0) * this.mPerDegLon,
      z: -(lat - this.lat0) * this.mPerDegLat,
    };
  }

  /** @returns {{lat:number, lon:number}} */
  toLatLon(x, z) {
    return {
      lat: this.lat0 - z / this.mPerDegLat,
      lon: this.lon0 + x / this.mPerDegLon,
    };
  }
}

/** Compass heading in degrees (0 = north, 90 = east) for a game-space yaw. */
export function yawToHeading(yaw) {
  // yaw 0 faces -z (north); positive yaw turns left (counter-clockwise from above).
  const h = (-yaw / DEG) % 360;
  return h < 0 ? h + 360 : h;
}

export function headingToYaw(headingDeg) {
  return -headingDeg * DEG;
}

export function googleMapsUrl(lat, lon, zoom = 19) {
  return `https://www.google.com/maps/@${lat.toFixed(6)},${lon.toFixed(6)},${zoom}z`;
}

export function streetViewUrl(lat, lon, heading = 0) {
  return (
    `https://www.google.com/maps/@?api=1&map_action=pano` +
    `&viewpoint=${lat.toFixed(6)},${lon.toFixed(6)}&heading=${Math.round(heading)}&pitch=0&fov=90`
  );
}
