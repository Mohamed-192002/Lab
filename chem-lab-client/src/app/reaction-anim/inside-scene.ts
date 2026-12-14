import { AnalysisResult, SpeciesResult } from '../core/models';
import { T, clamp, ease, smooth } from './timeline';

/**
 * 3D model of the reaction for the "inside the reaction" view: molecule shapes (VSEPR-like), where every
 * molecule flies in from, and which product slot every atom ends up in. Pure math, no three.js here.
 */

export type V3 = [number, number, number];

export interface Template {
  formula: string;
  charge: number;
  atoms: { el: string; p: V3 }[];
  bonds: [number, number][];
  /** Bounding radius. */
  radius: number;
}

const RADIUS: Record<string, number> = {
  H: 0.3, C: 0.48, N: 0.46, O: 0.44, F: 0.42, Cl: 0.6, Br: 0.66, I: 0.74, S: 0.6, P: 0.6, B: 0.5, Si: 0.62,
  Li: 0.66, Na: 0.72, K: 0.82, Mg: 0.68, Ca: 0.76, Ba: 0.82, Al: 0.64, Fe: 0.62, Cu: 0.62, Zn: 0.62, Ag: 0.68,
  Au: 0.68, Pb: 0.72, Mn: 0.62, He: 0.3, Ne: 0.34, Ar: 0.42,
};
export const atomRadius = (el: string) => RADIUS[el] ?? 0.6;

const VALENCE: Record<string, number> = {
  H: 1, C: 4, N: 3, O: 2, S: 2, P: 3, B: 3, Si: 4, F: 1, Cl: 1, Br: 1, I: 1,
  Li: 1, Na: 1, K: 1, Rb: 1, Cs: 1, Be: 2, Mg: 2, Ca: 2, Sr: 2, Ba: 2, Al: 3,
};
const NONMETALS = new Set(['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Se', 'Br', 'I', 'B', 'Si', 'As']);
const valence = (el: string) => VALENCE[el] ?? 2;

// ---------- vector helpers ----------
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Rotates v around a unit axis by angle (Rodrigues). */
export function rotate(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, v);
  const d = dot(axis, v) * (1 - c);
  return [v[0] * c + k[0] * s + axis[0] * d, v[1] * c + k[1] * s + axis[1] * d, v[2] * c + k[2] * s + axis[2] * d];
}

/** Rotation that turns unit vector a into unit vector b, applied to v. */
function turn(v: V3, a: V3, b: V3): V3 {
  const c = dot(a, b);
  if (c > 0.9999) return v;
  if (c < -0.9999) {
    const ax = norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
    return rotate(v, ax, Math.PI);
  }
  return rotate(v, norm(cross(a, b)), Math.acos(c));
}

/** n points evenly spread on a unit sphere. */
export function fib(n: number): V3[] {
  const out: V3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(g * i) * r, y, Math.sin(g * i) * r]);
  }
  return out;
}

/** Deterministic pseudo-random in [0, 1). */
export const rnd = (i: number, salt: number) => {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export const rndDir = (i: number, salt: number): V3 =>
  norm([rnd(i, salt) * 2 - 1, rnd(i, salt + 1) * 2 - 1, rnd(i, salt + 2) * 2 - 1]);

/** Ideal bond directions around an atom with k neighbors (first one along +x). */
function idealDirs(el: string, k: number): V3[] {
  const t = 1 / Math.sqrt(3);
  const tetra: V3[] = [[t, t, t], [t, -t, -t], [-t, t, -t], [-t, -t, t]];
  const toX = (list: V3[]) => list.map((v) => turn(v, list[0], [1, 0, 0]));
  switch (k) {
    case 1: return [[1, 0, 0]];
    case 2:
      if (['O', 'S', 'Se'].includes(el)) {
        const a = (104.5 * Math.PI) / 180;
        return [[1, 0, 0], [Math.cos(a), Math.sin(a), 0]];
      }
      return [[1, 0, 0], [-1, 0, 0]];
    case 3:
      if (['N', 'P', 'As'].includes(el)) return toX(tetra.slice(0, 3));
      return [[1, 0, 0], [-0.5, Math.sqrt(3) / 2, 0], [-0.5, -Math.sqrt(3) / 2, 0]];
    case 4: return toX(tetra);
    case 5: return [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0], [0, 0, 1], [0, 0, -1]];
    case 6: return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    default: return toX(fib(k));
  }
}

const templateCache = new Map<string, Template>();

/** A 3D shape for a molecule from its element counts. Illustrative, close to VSEPR for small molecules. */
export function buildTemplate(s: SpeciesResult): Template {
  const key = `${s.formula}|${s.charge}`;
  const hit = templateCache.get(key);
  if (hit) return hit;

  const list: string[] = [];
  for (const [el, n] of Object.entries(s.atoms)) for (let i = 0; i < n; i++) list.push(el);
  const nbr: number[][] = list.map(() => []);
  const link = (a: number, b: number) => { nbr[a].push(b); nbr[b].push(a); };
  const heavy = list.map((el, i) => ({ el, i })).filter((x) => x.el !== 'H');
  const hs = list.map((el, i) => ({ el, i })).filter((x) => x.el === 'H');
  const free = (i: number) => valence(list[i]) - nbr[i].length;

  const carbons = heavy.filter((x) => x.el === 'C');
  let root = 0;
  if (carbons.length >= 2) {
    // carbon chain, other heavy atoms on the carbons
    for (let k = 1; k < carbons.length; k++) link(carbons[k - 1].i, carbons[k].i);
    root = carbons[0].i;
    for (const x of heavy.filter((h) => h.el !== 'C')) {
      const best = carbons.reduce((a, b) => (free(b.i) > free(a.i) ? b : a));
      link(best.i, x.i);
    }
  } else if (heavy.length) {
    // one central atom: the rarest non-metal (C in CO2, S in H2SO4, O in H2O)
    const count = (el: string) => s.atoms[el] ?? 0;
    const pool = heavy.filter((x) => NONMETALS.has(x.el)).length ? heavy.filter((x) => NONMETALS.has(x.el)) : heavy;
    const center = pool.reduce((a, b) => (count(b.el) < count(a.el) ? b : a));
    root = center.i;
    for (const x of heavy) if (x.i !== center.i) link(center.i, x.i);
  }
  // hydrogens go where there is room left (on O in H2SO4, on N in NH3 …)
  for (const h of hs) {
    const targets = heavy.length ? heavy : hs.filter((x) => x.i !== h.i && nbr[x.i].length === 0).slice(0, 1);
    if (!targets.length) continue;
    const best = targets.reduce((a, b) => (free(b.i) > free(a.i) ? b : a));
    if (best.i === h.i) continue;
    link(best.i, h.i);
  }
  if (!heavy.length && hs.length) root = hs[0].i;

  // place atoms breadth-first, each atom's bonds following its ideal geometry
  const pos: (V3 | null)[] = list.map(() => null);
  const bondLen = (a: number, b: number) => (atomRadius(list[a]) + atomRadius(list[b])) * 1.18;
  pos[root] = [0, 0, 0];
  const queue = [root];
  const parent = new Map<number, number>();
  const seen = new Set([root]);
  let twist = 0;
  while (queue.length) {
    const a = queue.shift()!;
    const dirs = idealDirs(list[a], nbr[a].length);
    const pa = parent.get(a);
    let mapped = dirs;
    if (pa !== undefined) {
      const back = norm(sub(pos[pa]!, pos[a]!));
      mapped = dirs.map((d) => turn(d, dirs[0], back));
      // spin the free bonds a bit so chains zig-zag instead of overlapping
      mapped = mapped.map((d, k) => (k === 0 ? d : rotate(d, back, (twist++ % 2 ? 1 : -1) * 0.3 + Math.PI)));
    }
    let slot = pa !== undefined ? 1 : 0;
    for (const b of nbr[a]) {
      if (b === pa) continue;
      if (seen.has(b)) continue;
      const d = mapped[slot++] ?? rndDir(b, 3);
      pos[b] = add(pos[a]!, mul(d, bondLen(a, b)));
      parent.set(b, a);
      seen.add(b);
      queue.push(b);
    }
  }
  // anything unconnected (shouldn't happen) floats next to the root
  list.forEach((_, i) => { if (!pos[i]) pos[i] = mul(rndDir(i, 7), 1.2); });

  const c = mul(pos.reduce<V3>((acc, p) => add(acc, p!), [0, 0, 0]), 1 / list.length);
  const atoms = list.map((el, i) => ({ el, p: sub(pos[i]!, c) }));
  const bonds: [number, number][] = [];
  nbr.forEach((ns, a) => ns.forEach((b) => { if (a < b) bonds.push([a, b]); }));
  const radius = Math.max(0.5, ...atoms.map((x) => len(x.p) + atomRadius(x.el)));
  const tpl: Template = { formula: s.formula, charge: s.charge, atoms, bonds, radius };
  templateCache.set(key, tpl);
  return tpl;
}

// ---------- the reaction in front of the camera ----------

export interface HeroMol {
  tpl: Template;
  /** Unit direction it comes from (reactant) / flies off to (product). */
  dir: V3;
  axis: V3;
  spin: number;
  atoms: number[];
}

export interface HeroAtom {
  el: string;
  r: number;
  mol: number;
  local: V3;
  prodMol: number;
  prodLocal: V3;
  jitter: V3;
  delay: number;
}

export interface InsidePlan {
  reactants: HeroMol[];
  products: HeroMol[];
  atoms: HeroAtom[];
  near: number;
  pnear: number;
  /** Templates for the background swarm, weighted by coefficients. */
  bgReact: Template[];
  bgProd: Template[];
}

const START = 5.5;

export function buildInside(a: AnalysisResult, rc: number[], pc: number[]): InsidePlan | null {
  const mols = (list: SpeciesResult[], coefs: number[]) =>
    list.flatMap((s, i) => (Object.keys(s.atoms).length ? Array.from({ length: coefs[i] }, () => buildTemplate(s)) : []));
  const rt = mols(a.reactants, rc);
  const pt = mols(a.products, pc);
  if (!rt.length || !pt.length) return null;

  const avg = (l: Template[]) => l.reduce((s, x) => s + x.radius, 0) / l.length;
  const near = rt.length === 1 ? 0 : avg(rt) * (0.9 + 0.55 * Math.cbrt(rt.length));
  const pnear = pt.length === 1 ? 0 : avg(pt) * (1.1 + 0.6 * Math.cbrt(pt.length));

  // spread around the middle, mostly sideways so they stay in front of the camera
  const dirs = (n: number, salt: number) => (n === 2 ? [[1, 0.15, 0.2], [-1, -0.15, -0.2]] as V3[] : fib(n))
    .map((d) => rotate(norm([d[0], d[1] * 0.45, d[2]]), [0, 1, 0], salt));
  const rd = dirs(rt.length, 0.4);
  const pd = dirs(pt.length, 1.3);

  const atoms: HeroAtom[] = [];
  const reactants: HeroMol[] = rt.map((tpl, m) => {
    const ids = tpl.atoms.map((x) => atoms.push({
      el: x.el, r: atomRadius(x.el), mol: m, local: x.p, prodMol: -1, prodLocal: [0, 0, 0],
      jitter: rndDir(atoms.length, 11), delay: 0,
    }) - 1);
    return { tpl, dir: rt.length === 1 ? [1, 0, 0] : rd[m], axis: rndDir(m, 21), spin: 0.5 + rnd(m, 22) * 0.6, atoms: ids };
  });
  // atoms[k] = hero atom sitting at the template's k-th atom
  const products: HeroMol[] = pt.map((tpl, m) => ({
    tpl, dir: pt.length === 1 ? [0, 1, 0] : pd[m], axis: rndDir(m, 31), spin: 0.25 + rnd(m, 32) * 0.35,
    atoms: new Array<number>(tpl.atoms.length).fill(-1),
  }));

  const plan: InsidePlan = {
    reactants, products, atoms, near, pnear,
    bgReact: rt, bgProd: pt,
  };

  // every product slot gets the nearest free reactant atom of the same element
  const slots = products.flatMap((m, mi) => m.tpl.atoms.map((x, k) => ({ el: x.el, mol: mi, k, local: x.p, pos: add(mul(m.dir, pnear), x.p) })));
  const spreadAt = atoms.map((_, i) => heroSpread(plan, i));
  const used = new Set<number>();
  const pairs: { s: number; a: number; d: number }[] = [];
  slots.forEach((s, si) => atoms.forEach((x, ai) => { if (x.el === s.el) pairs.push({ s: si, a: ai, d: len(sub(s.pos, spreadAt[ai])) }); }));
  pairs.sort((p, q) => p.d - q.d);
  const filled = new Set<number>();
  for (const p of pairs) {
    if (filled.has(p.s) || used.has(p.a)) continue;
    filled.add(p.s);
    used.add(p.a);
    const s = slots[p.s];
    atoms[p.a].prodMol = s.mol;
    atoms[p.a].prodLocal = s.local;
    products[s.mol].atoms[s.k] = p.a;
  }
  if (filled.size !== slots.length || used.size !== atoms.length) return null;
  atoms.forEach((x, i) => (x.delay = rnd(i, 41) * 0.5));
  return plan;
}

/** Where a reactant molecule's center is at time t. */
function reactCenter(p: InsidePlan, m: HeroMol, t: number): V3 {
  const far = mul(m.dir, START);
  const close = mul(m.dir, p.near);
  const drift: V3 = [Math.sin(t * 0.7 + m.spin * 5) * 0.3, Math.cos(t * 0.6 + m.spin * 3) * 0.3, 0];
  if (t < T.approach) return add(far, drift);
  if (t < T.shake) return add(lerp3(far, close, ease((t - T.approach) / (T.shake - T.approach))), mul(drift, 1 - (t - T.approach) / (T.shake - T.approach)));
  return close;
}

/** Position of hero atom i while it is still in its reactant molecule. */
function inReactant(p: InsidePlan, i: number, t: number, vib: number): V3 {
  const a = p.atoms[i];
  const m = p.reactants[a.mol];
  const stretch = 1 + 0.18 * vib;
  const local = rotate(mul(a.local, stretch), m.axis, m.spin * Math.min(t, T.brk));
  const shake = vib > 0 ? mul(a.jitter, Math.sin(t * 40 + i) * 0.08 * vib) : [0, 0, 0] as V3;
  return add(add(reactCenter(p, m, t), local), shake);
}

/** Free atom right after the bonds break. */
export function heroSpread(p: InsidePlan, i: number): V3 {
  const base = inReactant(p, i, T.brk, 0);
  const out = len(base) > 0.01 ? norm(base) : p.atoms[i].jitter;
  return add(add(base, mul(out, 0.9)), mul(p.atoms[i].jitter, 0.5));
}

function prodCenter(p: InsidePlan, m: HeroMol, t: number): V3 {
  const k = ease(clamp((t - T.done) / (T.end - T.done + 2)));
  return mul(m.dir, p.pnear + k * 1.4);
}

function inProduct(p: InsidePlan, i: number, t: number): V3 {
  const a = p.atoms[i];
  const m = p.products[a.prodMol];
  const turnT = Math.max(0, t - T.done);
  return add(prodCenter(p, m, t), rotate(a.prodLocal, m.axis, m.spin * turnT));
}

/** How far atom i is on its way into the product (0..1). */
export function arrival(p: InsidePlan, i: number, t: number) {
  return ease(clamp((t - T.rearr - p.atoms[i].delay) / (T.done - T.rearr - 0.6)));
}

/** Vibration strength while the molecules collide (0..1). */
export function vibration(t: number) {
  // grows, peaks, and is back to 0 exactly when the bonds break (no jump)
  const u = (t - T.shake) / (T.brk - T.shake);
  return u > 0 && u < 1 ? Math.sin(u * Math.PI) * (0.6 + 0.4 * smooth(u * 2)) : 0;
}

export function heroPos(p: InsidePlan, i: number, t: number): V3 {
  if (t < T.brk) return inReactant(p, i, t, vibration(t));
  const spread = heroSpread(p, i);
  if (t < T.rearr) return lerp3(inReactant(p, i, T.brk, 0), spread, ease((t - T.brk) / (T.rearr - T.brk)));
  if (t < T.done + 0.01) return lerp3(spread, inProduct(p, i, T.done), arrival(p, i, t));
  return inProduct(p, i, t);
}

export function heroCenter(p: InsidePlan, product: boolean, m: number, t: number): V3 {
  return product ? prodCenter(p, p.products[m], t) : reactCenter(p, p.reactants[m], t);
}
