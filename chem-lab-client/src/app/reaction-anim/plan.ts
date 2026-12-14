import { AnalysisResult, SpeciesResult } from '../core/models';

/**
 * Turns an analyzed equation into a picture plan for the reaction animation:
 * every atom gets a start position (in a reactant molecule) and an end position (in a product molecule).
 * Molecule shapes are illustrative (a central atom with rings around it), not real geometry.
 */

export interface Pt { x: number; y: number }

export interface PlanAtom {
  el: string;
  color: string;
  ink: string;
  /** In its reactant molecule, at rest. */
  from: Pt;
  /** Its reactant molecule pushed to the middle, where the molecules collide. */
  near: Pt;
  /** Free atom after the bonds break. */
  spread: Pt;
  /** In its product molecule. */
  to: Pt;
  /** Small stagger (seconds) so atoms don't all move at once. */
  delay: number;
}

export interface PlanMolecule {
  formula: string;
  charge: number;
  /** Indexes into ReactionPlan.atoms. */
  atoms: number[];
  bonds: [number, number][];
  /** Where the formula label goes (under the molecule). */
  label: Pt;
}

export interface SpeciesCount { formula: string; charge: number; n: number; kind: 'ذرة' | 'أيون' | 'جزيء' }

export interface ReactionPlan {
  error: string | null;
  /** Atom radius in view units. */
  r: number;
  atoms: PlanAtom[];
  reactants: PlanMolecule[];
  products: PlanMolecule[];
  reactantList: SpeciesCount[];
  productList: SpeciesCount[];
  counts: { el: string; color: string; ink: string; left: number; right: number }[];
  /** The line wasn't balanced, so the balanced coefficients were used. */
  usedBalanced: boolean;
  /** Center of the collision zone. */
  mid: Pt;
}

export const VIEW = { w: 900, h: 400 };
const LEFT = { x: 20, y: 44, w: 360, h: 340 };
const RIGHT = { x: 520, y: 44, w: 360, h: 340 };
const MID: Pt = { x: 450, y: 214 };
const MAX_ATOMS = 160;
const LABEL_H = 16;

const COLORS: Record<string, string> = {
  H: '#f1f5f9', C: '#3f3f46', N: '#3b82f6', O: '#ef4444', F: '#84cc16', Cl: '#22c55e', Br: '#b45309', I: '#7c3aed',
  S: '#facc15', P: '#f97316', Na: '#a855f7', K: '#8b5cf6', Li: '#c084fc', Ca: '#64748b', Mg: '#0ea5e9', Ba: '#10b981',
  Fe: '#c2410c', Cu: '#d97706', Zn: '#94a3b8', Al: '#cbd5e1', Ag: '#e5e7eb', Au: '#eab308', Mn: '#db2777', Si: '#d6b38a',
  Pb: '#475569', Hg: '#9ca3af', Cr: '#14b8a6', Ni: '#65a30d', Co: '#be185d', Sn: '#a1a1aa', B: '#fda4af', He: '#67e8f9',
  Ne: '#f472b6', Ar: '#38bdf8',
};
const LIGHT = new Set(['H', 'S', 'Al', 'Ag', 'Au', 'Si', 'Zn', 'B', 'He', 'Hg', 'Sn', 'F']);

export function atomColor(el: string): { color: string; ink: string } {
  const known = COLORS[el];
  if (known) return { color: known, ink: LIGHT.has(el) ? '#1f2937' : '#fff' };
  let h = 0;
  for (const ch of el) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return { color: `hsl(${(h * 7) % 360} 55% 45%)`, ink: '#fff' };
}

/** Deterministic pseudo-random number in [-1, 1] for atom i. */
function jitter(i: number, salt: number) {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Element symbols of one molecule, central atom first and hydrogens last (they sit on the outside). */
function atomOrder(atoms: Record<string, number>): string[] {
  const entries = Object.entries(atoms).filter(([, n]) => n > 0);
  if (!entries.length) return [];
  const heavy = entries.filter(([el]) => el !== 'H');
  const center = (heavy.length ? heavy : entries).reduce((a, b) => (b[1] < a[1] ? b : a))[0];
  const out = [center];
  const rest: string[] = [];
  for (const [el, n] of entries) for (let k = 0; k < n - (el === center ? 1 : 0); k++) rest.push(el);
  rest.sort((a, b) => Number(a === 'H') - Number(b === 'H'));
  return out.concat(rest);
}

/** Unit-radius layout of a molecule with n atoms: positions, bonds and its outer radius. */
function shape(n: number, bent = false): { pos: Pt[]; bonds: [number, number][]; R: number } {
  if (bent && n === 3) {
    // H2O, H2S, SO2…: two atoms on a central O/S at ~105°
    const a = (52 * Math.PI) / 180;
    return {
      pos: [
        { x: 0, y: -0.5 },
        { x: -Math.sin(a) * 1.9, y: -0.5 + Math.cos(a) * 1.9 },
        { x: Math.sin(a) * 1.9, y: -0.5 + Math.cos(a) * 1.9 },
      ],
      bonds: [[0, 1], [0, 2]],
      R: 2.2,
    };
  }
  if (n === 1) return { pos: [{ x: 0, y: 0 }], bonds: [], R: 1 };
  if (n === 2) return { pos: [{ x: -0.95, y: 0 }, { x: 0.95, y: 0 }], bonds: [[0, 1]], R: 1.95 };
  const pos: Pt[] = [{ x: 0, y: 0 }];
  const bonds: [number, number][] = [];
  let prev = [0];
  let k = 1;
  let R = 1;
  while (pos.length < n) {
    const m = Math.min(6 * k, n - pos.length);
    const rad = 1.9 * k;
    // two atoms around a center (CO2) sit in a horizontal line
    const start = m === 2 ? 0 : -Math.PI / 2 + (k % 2 ? 0 : Math.PI / m);
    const ring: number[] = [];
    for (let i = 0; i < m; i++) {
      const a = start + (i * 2 * Math.PI) / m;
      const p = { x: Math.cos(a) * rad, y: Math.sin(a) * rad };
      const idx = pos.push(p) - 1;
      ring.push(idx);
      const nearest = prev.reduce((best, j) =>
        Math.hypot(pos[j].x - p.x, pos[j].y - p.y) < Math.hypot(pos[best].x - p.x, pos[best].y - p.y) ? j : best);
      bonds.push([nearest, idx]);
    }
    R = rad + 1;
    prev = ring;
    k++;
  }
  return { pos, bonds, R };
}

interface MolSpec { formula: string; charge: number; order: string[]; shape: ReturnType<typeof shape>; first: boolean }

function molecules(species: SpeciesResult[], coefs: number[]): MolSpec[] {
  const out: MolSpec[] = [];
  species.forEach((s, si) => {
    const order = atomOrder(s.atoms);
    if (!order.length) return; // electrons carry no atoms
    const sh = shape(order.length, ['O', 'S', 'Se'].includes(order[0]));
    for (let c = 0; c < coefs[si]; c++) out.push({ formula: s.formula, charge: s.charge, order, shape: sh, first: c === 0 });
  });
  return out;
}

/** Flow layout of molecules inside an area at atom radius r; null when they don't fit. */
function pack(mols: MolSpec[], area: typeof LEFT, r: number): Pt[] | null {
  const gap = Math.max(6, r * 0.7);
  const groupGap = r * 1.6;
  const rows: { items: { x: number; d: number }[]; w: number; h: number }[] = [];
  let row = { items: [] as { x: number; d: number }[], w: 0, h: 0 };
  for (const m of mols) {
    const d = 2 * m.shape.R * r;
    let extra = row.items.length ? (m.first ? groupGap : gap) : 0;
    if (d > area.w) return null;
    if (row.items.length && row.w + extra + d > area.w) {
      rows.push(row);
      row = { items: [], w: 0, h: 0 };
      extra = 0;
    }
    row.items.push({ x: row.w + extra + d / 2, d });
    row.w += extra + d;
    row.h = Math.max(row.h, d + LABEL_H);
  }
  if (row.items.length) rows.push(row);
  const total = rows.reduce((s, x) => s + x.h, 0) + gap * Math.max(0, rows.length - 1);
  if (total > area.h) return null;

  const centers: Pt[] = [];
  let y = area.y + (area.h - total) / 2;
  for (const rw of rows) {
    const x0 = area.x + (area.w - rw.w) / 2;
    const cy = y + (rw.h - LABEL_H) / 2;
    for (const it of rw.items) centers.push({ x: x0 + it.x, y: cy });
    y += rw.h + gap;
  }
  return centers;
}

function list(species: SpeciesResult[], coefs: number[]): SpeciesCount[] {
  return species
    .map((s, i) => {
      const atomCount = Object.values(s.atoms).reduce((a, b) => a + b, 0);
      const kind: SpeciesCount['kind'] = s.charge !== 0 ? 'أيون' : atomCount === 1 ? 'ذرة' : 'جزيء';
      return { formula: s.formula, charge: s.charge, n: coefs[i], kind };
    });
}

/** 2 → "2+", -1 → "−", 0 → "". */
export function chargeText(charge: number) {
  if (!charge) return '';
  const n = Math.abs(charge);
  return `${n === 1 ? '' : n}${charge > 0 ? '+' : '−'}`;
}

function fail(error: string): ReactionPlan {
  return {
    error, r: 0, atoms: [], reactants: [], products: [], reactantList: [], productList: [], counts: [],
    usedBalanced: false, mid: MID,
  };
}

export function buildPlan(a: AnalysisResult): ReactionPlan {
  if (!a.isValid) return fail(a.error ?? 'المعادلة فيها خطأ، صلّحها الأول');
  if (!a.reactants.length || !a.products.length) return fail('اكتب المعادلة كاملة (متفاعلات → نواتج) عشان نقدر نوريها');

  let rc = a.reactants.map((s) => s.coefficient);
  let pc = a.products.map((s) => s.coefficient);
  let usedBalanced = false;
  if (!a.isBalanced) {
    const b = a.balancedCoefficients;
    if (!b) return fail('المعادلة دي مش ممكن تتوزن، فمينفعش نوريها بتحصل إزاي (الذرات لازم تكون نفس العدد قبل وبعد)');
    rc = b.slice(0, a.reactants.length);
    pc = b.slice(a.reactants.length);
    usedBalanced = true;
  }

  const left = molecules(a.reactants, rc);
  const right = molecules(a.products, pc);
  const total = left.reduce((s, m) => s + m.order.length, 0);
  if (total > MAX_ATOMS) return fail(`التفاعل ده فيه ${total} ذرة — كتير أوي عشان يتعرض بالرسم`);

  let r = 0;
  let lc: Pt[] | null = null;
  let rcn: Pt[] | null = null;
  for (let tryR = 24; tryR >= 3; tryR -= 0.5) {
    lc = pack(left, LEFT, tryR);
    rcn = pack(right, RIGHT, tryR);
    if (lc && rcn) { r = tryR; break; }
  }
  if (!lc || !rcn) return fail('الجزيئات كتير أوي ومش هتبان في الرسم');

  const atoms: PlanAtom[] = [];
  const reactants: PlanMolecule[] = left.map((m, mi) => {
    const c = lc![mi];
    // the molecule slides toward the middle, keeping its shape
    const nc = { x: MID.x - 70 + (c.x - (LEFT.x + LEFT.w / 2)) * 0.38, y: MID.y + (c.y - MID.y) * 0.55 };
    const ids = m.order.map((el, k) => {
      const p = m.shape.pos[k];
      const i = atoms.length;
      const spreadK = 1.8;
      atoms.push({
        el, ...atomColor(el),
        from: { x: c.x + p.x * r, y: c.y + p.y * r },
        near: { x: nc.x + p.x * r, y: nc.y + p.y * r },
        spread: {
          x: nc.x + 40 + p.x * r * spreadK + jitter(i, 1) * r * 1.2,
          y: nc.y + p.y * r * spreadK + jitter(i, 2) * r * 1.2,
        },
        to: { x: 0, y: 0 },
        delay: 0,
      });
      return i;
    });
    return {
      formula: m.formula, charge: m.charge, atoms: ids,
      bonds: m.shape.bonds.map(([x, y]) => [ids[x], ids[y]] as [number, number]),
      label: { x: c.x, y: c.y + m.shape.R * r + 13 },
    };
  });

  // product slots, then each one is filled with a reactant atom of the same element
  const slots: { el: string; p: Pt }[] = [];
  const productShapes = right.map((m, mi) => {
    const c = rcn![mi];
    const own = m.order.map((el, k) => slots.push({ el, p: { x: c.x + m.shape.pos[k].x * r, y: c.y + m.shape.pos[k].y * r } }) - 1);
    return { m, c, own };
  });

  const slotAtom = new Array<number>(slots.length).fill(-1);
  const elements = [...new Set(slots.map((s) => s.el).concat(atoms.map((x) => x.el)))];
  for (const el of elements) {
    const src = atoms.map((x, i) => ({ x, i })).filter((o) => o.x.el === el).sort((p, q) => p.x.from.y - q.x.from.y);
    const dst = slots.map((s, i) => ({ s, i })).filter((o) => o.s.el === el).sort((p, q) => p.s.p.y - q.s.p.y);
    if (src.length !== dst.length) return fail(`عدد ذرات ${el} مش متساوي في الناحيتين`);
    dst.forEach((d, k) => {
      slotAtom[d.i] = src[k].i;
      atoms[src[k].i].to = d.s.p;
    });
  }
  atoms.forEach((x, i) => (x.delay = ((x.to.y - LEFT.y) / LEFT.h) * 0.35 + Math.abs(jitter(i, 3)) * 0.15));

  const products: PlanMolecule[] = productShapes.map(({ m, c, own }) => {
    const ids = own.map((s) => slotAtom[s]);
    return {
      formula: m.formula, charge: m.charge, atoms: ids,
      bonds: m.shape.bonds.map(([x, y]) => [ids[x], ids[y]] as [number, number]),
      label: { x: c.x, y: c.y + m.shape.R * r + 13 },
    };
  });

  const counts = elements.map((el) => ({
    el, ...atomColor(el),
    left: atoms.filter((x) => x.el === el).length,
    right: slots.filter((s) => s.el === el).length,
  }));

  return {
    error: null, r, atoms, reactants, products,
    reactantList: list(a.reactants, rc), productList: list(a.products, pc),
    counts, usedBalanced, mid: MID,
  };
}
