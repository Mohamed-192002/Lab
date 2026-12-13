import { Token } from './models';

export interface PaletteItem {
  label: string;
  /** Optional hint shown as tooltip / caption. */
  hint?: string;
  tokens: Token[];
  /** CSS modifier for styling. */
  kind?: string;
}

const t = (t: Token['t'], v: string): Token => ({ t, v });

export const IONS: PaletteItem[] = [
  { label: 'OH', hint: 'هيدروكسيد', tokens: [t('grp', 'OH')] },
  { label: 'SO4', hint: 'كبريتات', tokens: [t('grp', 'SO4')] },
  { label: 'SO3', hint: 'كبريتيت', tokens: [t('grp', 'SO3')] },
  { label: 'NO3', hint: 'نترات', tokens: [t('grp', 'NO3')] },
  { label: 'NO2', hint: 'نيتريت', tokens: [t('grp', 'NO2')] },
  { label: 'CO3', hint: 'كربونات', tokens: [t('grp', 'CO3')] },
  { label: 'HCO3', hint: 'بيكربونات', tokens: [t('grp', 'HCO3')] },
  { label: 'PO4', hint: 'فوسفات', tokens: [t('grp', 'PO4')] },
  { label: 'NH4', hint: 'أمونيوم', tokens: [t('grp', 'NH4')] },
  { label: 'ClO3', hint: 'كلورات', tokens: [t('grp', 'ClO3')] },
  { label: 'MnO4', hint: 'برمنجنات', tokens: [t('grp', 'MnO4')] },
  { label: 'CrO4', hint: 'كرومات', tokens: [t('grp', 'CrO4')] },
  { label: 'Cr2O7', hint: 'ثاني كرومات', tokens: [t('grp', 'Cr2O7')] },
  { label: 'CH3COO', hint: 'أسيتات', tokens: [t('grp', 'CH3COO')] },
  { label: 'CN', hint: 'سيانيد', tokens: [t('grp', 'CN')] },
];

export const COMPOUNDS: PaletteItem[] = [
  { label: 'H2O', hint: 'ماء', tokens: [t('grp', 'H2O')] },
  { label: 'CO2', hint: 'ثاني أكسيد الكربون', tokens: [t('grp', 'CO2')] },
  { label: 'NaCl', hint: 'كلوريد الصوديوم', tokens: [t('grp', 'NaCl')] },
  { label: 'HCl', hint: 'حمض الهيدروكلوريك', tokens: [t('grp', 'HCl')] },
  { label: 'H2SO4', hint: 'حمض الكبريتيك', tokens: [t('grp', 'H2SO4')] },
  { label: 'HNO3', hint: 'حمض النيتريك', tokens: [t('grp', 'HNO3')] },
  { label: 'NaOH', hint: 'هيدروكسيد الصوديوم', tokens: [t('grp', 'NaOH')] },
  { label: 'NH3', hint: 'نشادر', tokens: [t('grp', 'NH3')] },
  { label: 'CH4', hint: 'ميثان', tokens: [t('grp', 'CH4')] },
  { label: 'C2H5OH', hint: 'إيثانول', tokens: [t('grp', 'C2H5OH')] },
  { label: 'C6H12O6', hint: 'جلوكوز', tokens: [t('grp', 'C6H12O6')] },
  { label: 'CaCO3', hint: 'كربونات الكالسيوم', tokens: [t('grp', 'CaCO3')] },
];

export const OPERATORS: PaletteItem[] = [
  { label: '+', hint: 'زائد', tokens: [t('op', '+')], kind: 'op' },
  { label: '→', hint: 'سهم تفاعل', tokens: [t('arrow', '→')], kind: 'arrow' },
  { label: '⇌', hint: 'تفاعل انعكاسي', tokens: [t('arrow', '⇌')], kind: 'arrow' },
  { label: '(', tokens: [t('paren', '(')] },
  { label: ')', tokens: [t('paren', ')')] },
  { label: '[', tokens: [t('paren', '[')] },
  { label: ']', tokens: [t('paren', ']')] },
  { label: '·', hint: 'ماء تبلور', tokens: [t('dot', '·')] },
  { label: '↑', hint: 'غاز متصاعد', tokens: [t('gas', '↑')] },
  { label: '↓', hint: 'راسب', tokens: [t('gas', '↓')] },
  { label: 'e⁻', hint: 'إلكترون', tokens: [t('el', 'e'), t('charge', '-')] },
];

export const STATES: PaletteItem[] = ['(s)', '(l)', '(g)', '(aq)'].map((v) => ({
  label: v,
  hint: { '(s)': 'صلب', '(l)': 'سائل', '(g)': 'غاز', '(aq)': 'محلول مائي' }[v],
  tokens: [t('state', v)],
  kind: 'state',
}));

export const CHARGES: PaletteItem[] = ['+', '-', '2+', '2-', '3+', '3-'].map((v) => ({
  label: v.replace('-', '−'),
  hint: 'شحنة',
  tokens: [t('charge', v)],
  kind: 'charge',
}));

export const DIGITS: PaletteItem[] = '1234567890'.split('').map((d) => ({
  label: d,
  hint: 'رقم: معامل لو في أول المادة، وإلا رقم سفلي',
  tokens: [t('num', d)],
  kind: 'num',
}));

export const CATEGORY_LABELS: Record<string, string> = {
  alkali: 'فلزات قلوية',
  alkaline: 'قلوية ترابية',
  transition: 'فلزات انتقالية',
  'post-transition': 'فلزات أخرى',
  metalloid: 'أشباه فلزات',
  nonmetal: 'لافلزات',
  halogen: 'هالوجينات',
  noble: 'غازات نبيلة',
  lanthanide: 'لانثانيدات',
  actinide: 'أكتينيدات',
};

/** Reaction conditions: dropped on a line they go over the nearest arrow. */
export const CONDITIONS: PaletteItem[] = [
  ['Δ', 'حرارة'],
  ['MnO2', 'عامل حفاز'],
  ['Fe', 'عامل حفاز'],
  ['Pt', 'عامل حفاز'],
  ['Ni', 'عامل حفاز'],
  ['V2O5', 'عامل حفاز'],
  ['H2SO4 مركز', 'حمض مركز'],
  ['ضوء', 'ضوء / UV'],
  ['تحليل كهربي', 'تيار كهربي'],
  ['ضغط عالي', 'ضغط'],
  ['450°C', 'درجة حرارة'],
].map(([v, hint]) => ({ label: v, hint, tokens: [t('cond', v)], kind: 'cond' }));