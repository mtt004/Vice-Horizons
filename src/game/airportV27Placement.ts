/** One rigid, metre-scale transform for every V27 airport asset and system. */
export const AIRPORT_V27_ORIGIN = { x: -6200, y: 11.5, z: 3260 } as const;
export const AIRPORT_V27_YAW = -0.07;
const cos = Math.cos(AIRPORT_V27_YAW);
const sin = Math.sin(AIRPORT_V27_YAW);

export function airportToWorld(x: number, y: number, z: number) {
  return { x: AIRPORT_V27_ORIGIN.x + cos * x + sin * z, y: AIRPORT_V27_ORIGIN.y + y,
    z: AIRPORT_V27_ORIGIN.z - sin * x + cos * z };
}

export function worldToAirport(x: number, y: number, z: number) {
  const dx = x - AIRPORT_V27_ORIGIN.x, dz = z - AIRPORT_V27_ORIGIN.z;
  return { x: cos * dx - sin * dz, y: y - AIRPORT_V27_ORIGIN.y, z: sin * dx + cos * dz };
}

/** V27 zero yaw faces +Z. Metadata compass headings start at -Z. */
export function airportHeadingToWorldYaw(degrees: number): number {
  return AIRPORT_V27_YAW + Math.PI - degrees * Math.PI / 180;
}

/** Pad follows the cleared airfield around the runway and the public forecourt.
 * The southwest edge narrows towards the gate to retain the existing shore. */
export const AIRPORT_V27_BOUNDARY = [
  [-1575, -655], [1380, -655], [1550, -205], [1550, 380],
  [900, 420], [-123, 704], [-249, 706], [-480, 440], [-1560, 380],
].map(([x, z]) => {
  const p = airportToWorld(x, 0, z);
  return [p.x, p.z] as const;
});
