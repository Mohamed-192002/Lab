import { SpeciesResult } from '../core/models';
import { Phase, colorOf, compKey, parse, table } from './substances';

/** How a substance looks on the bench. */
export type Form = 'granules' | 'ribbon' | 'powder' | 'chips' | 'crystals' | 'lump' | 'pellets' | 'liquid' | 'solution' | 'gas';

export interface Look {
  /** Arabic name, '' when unknown. */
  ar: string;
  form: Form;
  /** Color as students see it; null = colorless (clear liquid / invisible gas). */
  color: string | null;
  metal: boolean;
}

/** Colorless liquid tint (water-like). */
export const CLEAR = '#c4e1ff';

interface Entry {
  ar: string;
  form: Form;
  color?: string;
  /** Color when dissolved (undefined = colorless solution). */
  aq?: string;
  metal?: boolean;
}

const g = (ar: string, color?: string): Entry => ({ ar, form: 'gas', color });
const m = (ar: string, form: Form, color: string): Entry => ({ ar, form, color, metal: true });
const s = (ar: string, form: Form, color: string, aq?: string): Entry => ({ ar, form, color, aq });
const l = (ar: string, color?: string): Entry => ({ ar, form: 'liquid', color });

const LOOKS = table<Entry>({
  // gases
  H2: g('غاز الهيدروجين'), O2: g('غاز الأكسجين'), N2: g('غاز النيتروجين'), Cl2: g('غاز الكلور', '#c5e05a'),
  F2: g('غاز الفلور', '#f3f7a6'), CO2: g('ثاني أكسيد الكربون'), CO: g('أول أكسيد الكربون'), CH4: g('غاز الميثان'),
  C2H6: g('غاز الإيثان'), C2H4: g('غاز الإيثيلين'), C2H2: g('غاز الأسيتيلين'), C3H8: g('غاز البروبان'),
  C4H10: g('غاز البيوتان'), NH3: g('غاز النشادر'), NO: g('أكسيد النيتريك'), NO2: g('ثاني أكسيد النيتروجين', '#b4531f'),
  N2O4: g('رابع أكسيد النيتروجين'), SO2: g('ثاني أكسيد الكبريت'), SO3: g('ثالث أكسيد الكبريت'),
  H2S: g('كبريتيد الهيدروجين'), HCl: g('غاز كلوريد الهيدروجين'), O3: g('الأوزون', '#c7d2fe'),
  // liquids
  H2O: l('الماء'), Br2: l('البروم', '#8a2c0f'), Hg: { ar: 'الزئبق', form: 'liquid', color: '#c9cdd2', metal: true },
  H2O2: l('فوق أكسيد الهيدروجين'), C2H5OH: l('الكحول الإيثيلي'), CH3OH: l('الكحول الميثيلي'), CH3COOH: l('حمض الأسيتيك (الخل)'),
  C6H6: l('البنزين العطري'), C8H18: l('الأوكتان (البنزين)'), H2SO4: l('حمض الكبريتيك'), HNO3: l('حمض النيتريك'),
  'HCl|aq': { ar: 'حمض الهيدروكلوريك', form: 'solution' },
  // metals
  Zn: m('الخارصين', 'granules', '#9ca3af'), Mg: m('شريط الماغنسيوم', 'ribbon', '#d1d5db'), Fe: m('برادة الحديد', 'powder', '#57534e'),
  Cu: m('النحاس', 'chips', '#c2703d'), Al: m('الألومنيوم', 'chips', '#d6d8dc'), Na: m('الصوديوم', 'lump', '#d9dde2'),
  K: m('البوتاسيوم', 'lump', '#d4d8de'), Li: m('الليثيوم', 'lump', '#c8ccd2'), Ca: m('الكالسيوم', 'granules', '#e5e7eb'),
  Ag: m('الفضة', 'chips', '#e5e7eb'), Au: m('الذهب', 'chips', '#e6b422'), Pb: m('الرصاص', 'granules', '#6b7280'),
  Sn: m('القصدير', 'granules', '#cbd5e1'), Ni: m('النيكل', 'granules', '#b8b8a8'),
  // nonmetal solids
  C: s('الفحم (كربون)', 'lump', '#1c1917'), S: s('الكبريت', 'powder', '#facc15'), P4: s('الفوسفور الأبيض', 'lump', '#fef3c7'),
  I2: s('اليود', 'crystals', '#3b1d5e', '#a16207'), Si: s('السيليكون', 'chips', '#64748b'),
  // salts, oxides, bases
  NaCl: s('كلوريد الصوديوم (ملح الطعام)', 'crystals', '#f8fafc'), KCl: s('كلوريد البوتاسيوم', 'crystals', '#f8fafc'),
  NaOH: s('هيدروكسيد الصوديوم', 'pellets', '#f8fafc'), KOH: s('هيدروكسيد البوتاسيوم', 'pellets', '#f8fafc'),
  LiOH: s('هيدروكسيد الليثيوم', 'powder', '#f8fafc'), 'Ca(OH)2': s('هيدروكسيد الكالسيوم (الجير المطفأ)', 'powder', '#f5f5f4'),
  CaO: s('أكسيد الكالسيوم (الجير الحي)', 'lump', '#f5f5f0'), CaCO3: s('كربونات الكالسيوم (رخام)', 'chips', '#f1f0ea'),
  MgO: s('أكسيد الماغنسيوم', 'powder', '#fafafa'), 'Mg(OH)2': s('هيدروكسيد الماغنسيوم', 'powder', '#fafafa'),
  ZnO: s('أكسيد الخارصين', 'powder', '#fafafa'), Al2O3: s('أكسيد الألومنيوم', 'powder', '#fafafa'),
  CuO: s('أكسيد النحاس', 'powder', '#1f1d1b'), Cu2O: s('أكسيد النحاس الأحمر', 'powder', '#9f1d1d'),
  Fe2O3: s('أكسيد الحديد (الصدأ)', 'powder', '#8a2f12'), Fe3O4: s('أكسيد الحديد المغناطيسي', 'powder', '#2b2522'),
  FeS: s('كبريتيد الحديد', 'lump', '#3a3633'), MnO2: s('ثاني أكسيد المنجنيز', 'powder', '#262322'),
  CuSO4: s('كبريتات النحاس', 'crystals', '#1d4ed8', '#2f7bf0'), CuCl2: s('كلوريد النحاس', 'crystals', '#0f766e', '#14b8a6'),
  'Cu(OH)2': s('هيدروكسيد النحاس', 'powder', '#38a3e8'), FeSO4: s('كبريتات الحديد', 'crystals', '#a7d9a0', '#bfe8b5'),
  FeCl3: s('كلوريد الحديد III', 'crystals', '#8a5a12', '#d39a1a'), FeCl2: s('كلوريد الحديد II', 'crystals', '#9ccf74', '#c4e39a'),
  'Fe(OH)3': s('هيدروكسيد الحديد III', 'powder', '#9a4a12'), 'Fe(OH)2': s('هيدروكسيد الحديد II', 'powder', '#5f7a3a'),
  ZnSO4: s('كبريتات الخارصين', 'crystals', '#f8fafc'), ZnCl2: s('كلوريد الخارصين', 'crystals', '#f8fafc'),
  MgCl2: s('كلوريد الماغنسيوم', 'crystals', '#f8fafc'), CaCl2: s('كلوريد الكالسيوم', 'crystals', '#f8fafc'),
  BaCl2: s('كلوريد الباريوم', 'crystals', '#f8fafc'), AlCl3: s('كلوريد الألومنيوم', 'powder', '#f8fafc'),
  AgNO3: s('نترات الفضة', 'crystals', '#f8fafc'), AgCl: s('كلوريد الفضة', 'powder', '#f4f4f0'),
  AgBr: s('بروميد الفضة', 'powder', '#f3edc0'), AgI: s('يوديد الفضة', 'powder', '#f2dd7a'),
  BaSO4: s('كبريتات الباريوم', 'powder', '#fbfbfb'), CaSO4: s('كبريتات الكالسيوم', 'powder', '#f8f8f6'),
  PbI2: s('يوديد الرصاص', 'powder', '#f5c518'), KI: s('يوديد البوتاسيوم', 'crystals', '#f8fafc'),
  'Pb(NO3)2': s('نترات الرصاص', 'crystals', '#f8fafc'), NaNO3: s('نترات الصوديوم', 'crystals', '#f8fafc'),
  KNO3: s('نترات البوتاسيوم', 'crystals', '#f8fafc'), Na2SO4: s('كبريتات الصوديوم', 'crystals', '#f8fafc'),
  Na2CO3: s('كربونات الصوديوم', 'powder', '#f8fafc'), NaHCO3: s('بيكربونات الصوديوم', 'powder', '#f8fafc'),
  MgCO3: s('كربونات الماغنسيوم', 'powder', '#f8fafc'), NH4Cl: s('كلوريد الأمونيوم', 'powder', '#f8fafc'),
  NH4NO3: s('نترات الأمونيوم', 'crystals', '#f8fafc'), KClO3: s('كلورات البوتاسيوم', 'crystals', '#f8fafc'),
  KMnO4: s('برمنجنات البوتاسيوم', 'crystals', '#3b0a4f', '#86198f'), Na2O: s('أكسيد الصوديوم', 'powder', '#fafafa'),
  SiO2: s('ثاني أكسيد السيليكون (رمل)', 'powder', '#e7dcc4'), C6H12O6: s('الجلوكوز', 'powder', '#fafafa'),
  C12H22O11: s('السكروز (سكر)', 'crystals', '#fafafa'), CaC2: s('كربيد الكالسيوم', 'lump', '#57534e'),
  P4O10: s('خامس أكسيد الفوسفور', 'powder', '#fafafa'), ZnS: s('كبريتيد الخارصين', 'powder', '#f5f5f4'),
  CuS: s('كبريتيد النحاس', 'powder', '#111827'), PbO: s('أكسيد الرصاص', 'powder', '#d9a52b'),
});

const METALS = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Al', 'Fe', 'Cu', 'Zn', 'Ag', 'Au', 'Pb',
  'Sn', 'Ni', 'Co', 'Cr', 'Mn', 'Pt', 'Ti']);

const key = (formula: string) => compKey(parse(formula));
const SOLID_FORMS: Form[] = ['granules', 'ribbon', 'powder', 'chips', 'crystals', 'lump', 'pellets'];

/** What a substance looks like in the given state. */
export function lookOf(sp: SpeciesResult, phase: Phase): Look {
  const k = compKey(sp.atoms);
  const e = LOOKS.get(`${k}|${phase}`) ?? LOOKS.get(k);
  const fallback = colorOf(sp);
  const els = Object.keys(sp.atoms);
  const metal = e?.metal ?? (els.length === 1 && METALS.has(els[0]));
  const ar = e?.ar ?? '';
  if (phase === 'g') return { ar, form: 'gas', color: e?.form === 'gas' ? e.color ?? null : null, metal: false };
  if (phase === 'aq') {
    const color = e ? (e.form === 'solution' || e.form === 'liquid' ? e.color ?? null : e.aq ?? null) : fallback;
    return { ar: ar && e?.form !== 'solution' && e?.form !== 'liquid' ? `محلول ${ar}` : ar, form: 'solution', color, metal: false };
  }
  if (phase === 'l') return { ar, form: 'liquid', color: e?.form === 'liquid' ? e.color ?? null : fallback, metal };
  // solid
  if (e && SOLID_FORMS.includes(e.form)) return { ar, form: e.form, color: e.color ?? '#f1f5f9', metal };
  return { ar, form: metal ? 'granules' : 'powder', color: fallback ?? (metal ? '#a1a1aa' : '#f1f5f9'), metal };
}

/** Flame colors students see when these burn (or in a flame test). */
const FLAME: Record<string, string> = {
  Mg: '#ffffff', Na: '#ffb020', K: '#c69cff', Li: '#ff3b3b', Ca: '#ff7a1a', Cu: '#3ddc84', Ba: '#b5e655',
  Sr: '#ff2d2d', S: '#5b7cff', P: '#fff3c4', Fe: '#ffb347', Al: '#ffffff', Zn: '#c7f0ff',
};

/** Color of the flame when this substance burns. */
export function flameOf(sp: SpeciesResult): string {
  const els = Object.keys(sp.atoms);
  if (key('H2') === compKey(sp.atoms)) return '#a8ccff';
  if (els.length === 1) return FLAME[els[0]] ?? '#ff8a1a';
  if (els.includes('C') && els.includes('H')) return '#3b7bff';
  return '#ff8a1a';
}

/** Short Arabic word for the state. */
export function stateWord(l: Look) {
  if (l.form === 'gas') return 'غاز';
  if (l.form === 'solution') return 'محلول';
  if (l.form === 'liquid') return 'سائل';
  if (l.form === 'powder') return 'بودرة';
  if (l.form === 'crystals') return 'بلورات';
  if (l.form === 'ribbon') return 'شريط';
  return 'صلب';
}

/** Arabic color word (for observations like "راسب أبيض"). */
export function colorWord(hex: string | null): string {
  if (!hex) return 'عديم اللون';
  const [r, g2, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g2, b);
  const min = Math.min(r, g2, b);
  const light = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
  if (sat < 0.18 || max - min < 0.06) return light > 0.8 ? 'أبيض' : light < 0.25 ? 'أسود' : 'رمادي';
  let h = 0;
  if (max === r) h = ((g2 - b) / (max - min) + 6) % 6;
  else if (max === g2) h = (b - r) / (max - min) + 2;
  else h = (r - g2) / (max - min) + 4;
  h *= 60;
  if (h < 15 || h >= 340) return light < 0.35 ? 'أحمر غامق' : 'أحمر';
  if (h < 40) return light < 0.4 ? 'بني' : 'برتقالي';
  if (h < 65) return light < 0.4 ? 'بني' : 'أصفر';
  if (h < 160) return 'أخضر';
  if (h < 200) return 'أزرق مخضر';
  if (h < 255) return 'أزرق';
  if (h < 300) return 'بنفسجي';
  return 'وردي';
}
