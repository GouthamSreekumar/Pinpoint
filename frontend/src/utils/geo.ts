const EARTH_RADIUS_M = 6_371_000;

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Normalize an angle in degrees to [-180, 180). */
export function normalizeAngle(deg: number): number {
  const wrapped = (((deg % 360) + 540) % 360) - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

/** Normalize a compass bearing in degrees to [0, 360). */
export function normalizeCompass(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

/**
 * Forward azimuth bearing from (lat1, lng1) to (lat2, lng2) in degrees [0, 360),
 * where 0 = North, 90 = East, clockwise.
 */
export function bearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = degToRad(lat1);
  const p2 = degToRad(lat2);
  const dLon = degToRad(lng2 - lng1);
  const y = Math.sin(dLon) * Math.cos(p2);
  const x =
    Math.cos(p1) * Math.sin(p2) -
    Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return normalizeCompass(radToDeg(Math.atan2(y, x)));
}

/** Great-circle Haversine distance in meters between two WGS84 coordinates. */
export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const p1 = degToRad(lat1);
  const p2 = degToRad(lat2);
  const dp = degToRad(lat2 - lat1);
  const dl = degToRad(lng2 - lng1);
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Convert a world compass heading (0 = N, 90 = E, clockwise) into a
 * Photo Sphere Viewer yaw relative to panorama centre (`compass` degrees),
 * normalized to [-180, 180). Positive PSV yaw rotates the camera right (clockwise).
 */
export function headingToYaw(heading: number, compass: number): number {
  return normalizeAngle(heading - compass);
}

/**
 * Convert a Photo Sphere Viewer yaw (degrees relative to panorama centre)
 * back into a world compass heading in [0, 360).
 */
export function yawToHeading(yaw: number, compass: number): number {
  return normalizeCompass(compass + yaw);
}
