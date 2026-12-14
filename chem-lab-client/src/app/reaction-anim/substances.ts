import { SpeciesResult } from '../core/models';

/** Physical state used by the lab view. */
export type Phase = 's' | 'l' | 'g' | 'aq';

/** Element counts of a formula like "Ca(OH)2" (only used for the small tables below). */
export function parse(formula: string): Record<string, number> {
  const stack: Record<string, number>[] = [{}];
  const re = /([A-Z][a-z]?|\(|\)|\d+)/g;
  const tokens = formula.match(re) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const next = tokens[i + 1];
    const n = next && /^\d+$/.test(next) ? +next : 1;
    if (tk === '(') stack.push({});
    else if (tk === ')') {
      const g = stack.pop()!;
      const top = stack[stack.length - 1];
      for (const [el, k] of Object.entries(g)) top[el] = (top[el] ?? 0) + k * n;
      if (n !== 1 || /^\d+$/.test(next ?? '')) i++;
    } else if (/^[A-Z]/.test(tk)) {
      const top = stack[stack.length - 1];
      top[tk] = (top[tk] ?? 0) + n;
      if (next && /^\d+$/.test(next)) i++;
    }
  }
  return stack[0];
}

/** Same key for "CaO2H2" and "Ca(OH)2". */
export function compKey(atoms: Record<string, number>) {
  return Object.keys(atoms).filter((k) => atoms[k] > 0).sort().map((k) => k + atoms[k]).join('');
}

export function table<T>(src: Record<string, T>): Map<string, T> {
  const m = new Map<string, T>();
  for (const [k, v] of Object.entries(src)) {
    const [f, st] = k.split('|');
    m.set(compKey(parse(f)) + (st ? `|${st}` : ''), v);
  }
  return m;
}

/**
 * Standard enthalpies of formation ΔHf° (kJ/mol, 25 °C). A key without a state is the usual state at room temperature.
 * Elements in their standard form are 0 and are not listed.
 */
const HF = table<number>({
  'H2O': -285.8, 'H2O|l': -285.8, 'H2O|g': -241.8, 'H2O2': -187.8, 'CO2': -393.5, 'CO': -110.5, 'CH4': -74.8,
  'C2H6': -84.7, 'C2H4': 52.3, 'C2H2': 226.7, 'C3H8': -103.8, 'C4H10': -125.6, 'C8H18': -250.1, 'C6H6': 49.0,
  'C2H5OH': -277.7, 'CH3OH': -238.7, 'CH3COOH': -484.5, 'C6H12O6': -1273.3, 'C12H22O11': -2226.1,
  'NH3': -46.1, 'NO': 90.3, 'NO2': 33.2, 'N2O4': 9.2, 'N2O': 82.1, 'HNO3': -174.1, 'NH4Cl': -314.4, 'NH4NO3': -365.6,
  'SO2': -296.8, 'SO3': -395.7, 'H2SO4': -814.0, 'H2S': -20.6, 'O3': 142.7,
  'HCl': -92.3, 'HCl|aq': -167.2, 'HF': -271.1, 'HBr': -36.3, 'HI': 26.5,
  'NaCl': -411.2, 'NaOH': -425.6, 'NaOH|aq': -470.1, 'Na2O': -414.2, 'Na2O2': -510.9, 'Na2CO3': -1130.7, 'NaHCO3': -950.8,
  'Na2SO4': -1387.1, 'NaNO3': -467.9, 'KCl': -436.7, 'KClO3': -397.7, 'KOH': -424.8, 'K2O': -361.5, 'KNO3': -494.6,
  'KMnO4': -837.2, 'Li2O': -597.9, 'LiOH': -484.9,
  'CaO': -635.1, 'CaCO3': -1206.9, 'Ca(OH)2': -986.1, 'CaCl2': -795.4, 'CaSO4': -1434.1, 'CaC2': -59.8,
  'MgO': -601.7, 'MgCl2': -641.3, 'MgCO3': -1095.8, 'Mg(OH)2': -924.5, 'BaO': -553.5, 'BaSO4': -1473.2, 'BaCl2': -858.6,
  'Al2O3': -1675.7, 'AlCl3': -704.2, 'Fe2O3': -824.2, 'Fe3O4': -1118.4, 'FeO': -272.0, 'FeS': -100.0, 'FeCl3': -399.5,
  'FeCl2': -341.8, 'FeSO4': -928.4, 'CuO': -157.3, 'Cu2O': -168.6, 'CuSO4': -771.4, 'CuCl2': -220.1, 'CuS': -53.1,
  'ZnO': -350.5, 'ZnS': -206.0, 'ZnSO4': -982.8, 'ZnCl2': -415.1, 'Ag2O': -31.1, 'AgCl': -127.1, 'AgNO3': -124.4,
  'PbO': -219.0, 'MnO2': -520.0, 'SiO2': -910.9, 'PCl3': -319.7, 'PCl5': -443.5, 'P4O10': -2984.0,
  // dissolved in water
  'NaCl|aq': -407.3, 'KCl|aq': -419.5, 'KOH|aq': -482.4, 'AgNO3|aq': -101.8, 'NaNO3|aq': -447.5, 'ZnCl2|aq': -488.2,
  'CuSO4|aq': -844.5, 'ZnSO4|aq': -1063.2, 'H2SO4|aq': -909.3, 'HNO3|aq': -207.4, 'NH3|aq': -80.3, 'Na2SO4|aq': -1389.5,
  'CaCl2|aq': -877.1, 'MgCl2|aq': -801.2,
});

/** Elements whose standard form is these molecules (ΔHf = 0). */
const ELEMENT_FORMS = new Set(['H2', 'O2', 'N2', 'F2', 'Cl2', 'Br2', 'I2', 'P4', 'S8'].map((f) => compKey(parse(f))));

function enthalpy(s: SpeciesResult, phase: Phase): number | null {
  if (s.charge) return null;
  const key = compKey(s.atoms);
  const els = Object.keys(s.atoms);
  // a single element: 0 in its standard form (Fe, C, S, H2, O2 …); O3 is in the table
  if (els.length === 1 && (s.atoms[els[0]] === 1 || ELEMENT_FORMS.has(key))) return 0;
  const exact = HF.get(`${key}|${phase}`);
  if (exact !== undefined) return exact;
  // a dissolved substance needs its own value: the solid's would give a wrong ΔH
  if (phase === 'aq') return null;
  return HF.get(key) ?? null;
}

/** ΔH of the reaction in kJ (products − reactants), or null when some substance isn't in the table. */
export function reactionEnthalpy(items: { s: SpeciesResult; n: number; phase: Phase; product: boolean }[]): number | null {
  let sum = 0;
  for (const x of items) {
    const h = enthalpy(x.s, x.phase);
    if (h === null) return null;
    sum += (x.product ? 1 : -1) * x.n * h;
  }
  return Math.round(sum * 10) / 10;
}

const GASES = new Set(['H2', 'O2', 'N2', 'F2', 'Cl2', 'CO2', 'CO', 'NH3', 'CH4', 'C2H6', 'C2H4', 'C2H2', 'C3H8', 'C4H10',
  'NO', 'NO2', 'N2O', 'N2O4', 'SO2', 'SO3', 'H2S', 'HCl', 'HF', 'HBr', 'HI', 'O3', 'He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn']
  .map((f) => compKey(parse(f))));
const LIQUIDS = new Set(['H2O', 'Br2', 'Hg', 'H2O2', 'C2H5OH', 'CH3OH', 'CH3COOH', 'C6H6', 'C8H18', 'H2SO4', 'HNO3', 'PCl3']
  .map((f) => compKey(parse(f))));
const METALS = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Al', 'Fe', 'Cu', 'Zn', 'Ag', 'Au', 'Pb',
  'Sn', 'Ni', 'Co', 'Cr', 'Mn', 'Hg', 'Pt', 'Ti']);
/** Salts that dissolve in water (so they stay in the solution instead of falling as a precipitate). */
const SOLUBLE = new Set(['NaCl', 'KCl', 'NaOH', 'KOH', 'NaNO3', 'KNO3', 'AgNO3', 'Na2SO4', 'CuSO4', 'ZnSO4', 'FeSO4', 'FeCl3',
  'FeCl2', 'CuCl2', 'ZnCl2', 'MgCl2', 'CaCl2', 'BaCl2', 'AlCl3', 'Na2CO3', 'NaHCO3', 'NH4Cl', 'NH4NO3', 'KMnO4', 'LiOH',
  'HCl', 'HNO3', 'H2SO4'].map((f) => compKey(parse(f))));

/** The state written in the equation, else a sensible guess for a school lab. */
export function phaseOf(s: SpeciesResult, inWater: boolean): Phase {
  const st = s.state as Phase | null;
  if (st === 's' || st === 'l' || st === 'g' || st === 'aq') return st;
  const key = compKey(s.atoms);
  if (GASES.has(key)) return 'g';
  if (LIQUIDS.has(key)) return 'l';
  if (s.charge || (inWater && SOLUBLE.has(key))) return 'aq';
  if (Object.keys(s.atoms).some((el) => METALS.has(el)) || Object.keys(s.atoms).length === 1) return 's';
  return inWater ? 'aq' : 's';
}

/** Colors students actually see in the lab; null = colorless. */
const COLORS = table<string>({
  'CuSO4': '#3b82f6', 'CuCl2': '#14b8a6', 'Cu(OH)2': '#38bdf8', 'Cu': '#b45309', 'CuO': '#1f2937', 'Cu2O': '#b91c1c',
  'Fe2O3': '#9a3412', 'Fe3O4': '#292524', 'Fe(OH)3': '#a16207', 'Fe(OH)2': '#4d7c0f', 'FeCl3': '#ca8a04', 'FeSO4': '#86efac',
  'FeCl2': '#a3e635', 'FeS': '#44403c', 'Fe': '#71717a', 'KMnO4': '#7e22ce', 'MnO2': '#292524', 'I2': '#6d28d9',
  'Cl2': '#bef264', 'Br2': '#b45309', 'NO2': '#c2410c', 'S': '#facc15', 'AgCl': '#f8fafc', 'AgBr': '#fef9c3',
  'AgI': '#fde68a', 'BaSO4': '#f8fafc', 'CaCO3': '#f8fafc', 'PbI2': '#facc15', 'Mg': '#d4d4d8', 'MgO': '#f8fafc',
  'Zn': '#a1a1aa', 'ZnO': '#f8fafc', 'Al': '#d4d4d8', 'Al2O3': '#f8fafc', 'C': '#18181b', 'CaO': '#f5f5f4',
  'Ca(OH)2': '#f5f5f4', 'NaCl': '#f8fafc', 'P4': '#fef3c7', 'Na': '#d4d4d8', 'K': '#d4d4d8', 'Ag': '#e5e7eb',
});

export function colorOf(s: SpeciesResult): string | null {
  return COLORS.get(compKey(s.atoms)) ?? null;
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '−': '⁻', '-': '⁻' };

/** "H2SO4", 2 → "H₂SO₄²⁺" as plain text (for SVG labels). */
export function pretty(formula: string, charge = 0) {
  const body = formula.replace(/([A-Za-z)\]])(\d+)/g, (_, a: string, d: string) => a + [...d].map((c) => SUB[+c]).join(''));
  if (!charge) return body;
  const n = Math.abs(charge);
  return body + [...`${n === 1 ? '' : n}${charge > 0 ? '+' : '-'}`].map((c) => SUP[c]).join('');
}

/** Mixes two #rrggbb colors. */
export function mix(a: string, b: string, k: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * k).toString(16).padStart(2, '0')).join('');
}

export const PHASE_WORD: Record<Phase, string> = { g: 'غاز', l: 'سائل', s: 'صلب', aq: 'محلول' };
