/**
 * Deterministic value noise used to sculpt the twin's cortical surface.
 *
 * Kept dependency-free and integer-hashed so the brain geometry is byte-identical
 * on every machine and across hot reloads — a random surface would make the model
 * visibly "pop" between renders.
 */

function hashLattice(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);

  const c000 = hashLattice(xi, yi, zi);
  const c100 = hashLattice(xi + 1, yi, zi);
  const c010 = hashLattice(xi, yi + 1, zi);
  const c110 = hashLattice(xi + 1, yi + 1, zi);
  const c001 = hashLattice(xi, yi, zi + 1);
  const c101 = hashLattice(xi + 1, yi, zi + 1);
  const c011 = hashLattice(xi, yi + 1, zi + 1);
  const c111 = hashLattice(xi + 1, yi + 1, zi + 1);

  const x00 = c000 + (c100 - c000) * xf;
  const x10 = c010 + (c110 - c010) * xf;
  const x01 = c001 + (c101 - c001) * xf;
  const x11 = c011 + (c111 - c011) * xf;

  const y0 = x00 + (x10 - x00) * yf;
  const y1 = x01 + (x11 - x01) * yf;

  return y0 + (y1 - y0) * zf;
}

/** Fractal Brownian motion — the layered octaves give gyri their hierarchy. */
export function fbm3(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  lacunarity = 2.05,
  gain = 0.5,
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    sum += amplitude * valueNoise3(x * frequency, y * frequency, z * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }

  return sum / norm;
}
