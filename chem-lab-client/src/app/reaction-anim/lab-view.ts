import { DecimalPipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { Conditions } from './conditions';
import { PHASE_WORD, Phase, mix, pretty } from './substances';
import { T, clamp, heatClock, progress, smooth } from './timeline';

/** One substance as the lab view sees it. */
export interface LabSub {
  formula: string;
  charge: number;
  n: number;
  phase: Phase;
  /** Its real color, or null when colorless. */
  color: string | null;
}

const CX = 430;
const NECK_TOP = 40;
const SHOULDER = 140;
const BOTTOM = 290;
const LIQUID_TOP = 200;
const FLASK = `M405,${NECK_TOP} L405,${SHOULDER} L320,282 Q316,${BOTTOM} 328,${BOTTOM} L532,${BOTTOM} Q544,${BOTTOM} 540,282 L455,${SHOULDER} L455,${NECK_TOP} Z`;

const REACT_DOTS = ['#60a5fa', '#f87171', '#34d399', '#fbbf24'];
const PROD_DOTS = ['#c084fc', '#f472b6', '#22d3ee', '#fb923c'];
const WATER = '#7dd3fc';

const rnd = (i: number, salt: number) => {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Half width of the flask inside, at height y. */
const halfWidth = (y: number) => (y <= SHOULDER ? 24 : 24 + ((y - SHOULDER) / (282 - SHOULDER)) * 86);

/** The reaction as students would see it in the lab: flask, burner, thermometer, bubbles, precipitate, color. */
@Component({
  selector: 'chem-lab-view',
  imports: [DecimalPipe],
  templateUrl: './lab-view.html',
  styleUrl: './views.scss',
})
export class LabView {
  readonly time = input.required<number>();
  readonly step = input.required<number>();
  readonly reactants = input.required<LabSub[]>();
  readonly products = input.required<LabSub[]>();
  readonly cond = input.required<Conditions>();
  /** ΔH in kJ (negative = gives out heat), null when unknown. */
  readonly deltaH = input<number | null>(null);

  readonly flask = FLASK;
  readonly cx = CX;
  readonly pretty = pretty;
  readonly phaseWord = PHASE_WORD;

  /** Everything that doesn't change with time. */
  readonly setup = computed(() => {
    const r = this.reactants();
    const p = this.products();
    const c = this.cond();
    const dH = this.deltaH();
    const inWater = r.some((x) => x.phase === 'aq' || x.phase === 'l');
    const gasIn = r.filter((x) => x.phase === 'g');
    const gasOut = p.filter((x) => x.phase === 'g');
    const closed = !inWater || !!c.pressure;
    const precipitate = inWater ? p.filter((x) => x.phase === 's') : [];
    const solidsIn = r.filter((x) => x.phase === 's');
    const solidsOut = inWater ? [] : p.filter((x) => x.phase === 's');
    const liquidOut = !inWater ? p.filter((x) => x.phase === 'l' || x.phase === 'aq') : [];

    const liquidColor = (list: LabSub[]) => list.find((x) => (x.phase === 'aq' || x.phase === 'l') && x.color)?.color ?? WATER;
    const solidColor = (list: LabSub[]) => list.find((x) => x.color)?.color ?? '#a8a29e';

    // temperature the thermometer reaches
    let target = 25;
    if (c.temp !== null) target = c.temp;
    else if (c.heat) target = 150;
    else if (c.spark || c.light || c.electric) target = 25;
    let selfHeat: 'hot' | 'cold' | null = null;
    if (dH !== null && Math.abs(dH) > 5) {
      selfHeat = dH < 0 ? 'hot' : 'cold';
      if (!c.heat && c.temp === null) target = dH < 0 ? 25 + Math.min(55, -dH / 8) : Math.max(4, 25 - Math.min(18, dH / 8));
    }
    const tMax = Math.max(120, Math.ceil((target + 30) / 50) * 50);

    // gas particles: each dot is a reactant molecule before the reaction and a product molecule after
    const slots = (list: LabSub[], all: LabSub[], palette: string[]) =>
      list.flatMap((x) => Array.from({ length: Math.min(4, x.n) }, () => ({ s: x, color: this.colorFor(x, all, palette) })));
    const before = slots(gasIn, r, REACT_DOTS);
    const after = closed ? slots(gasOut, p, PROD_DOTS) : [];
    const N = before.length || after.length ? 26 : 0;
    const top = inWater ? 150 : 150;
    const bottom = inWater ? LIQUID_TOP - 8 : BOTTOM - 10;
    const dots = Array.from({ length: N }, (_, i) => {
      const y = top + rnd(i, 1) * (bottom - top);
      return {
        y,
        x: CX + (rnd(i, 2) * 2 - 1) * (halfWidth(y) - 10),
        th: 0.05 + rnd(i, 3) * 0.9,
        ph: rnd(i, 4) * 6.28,
        from: before.length ? before[i % before.length] : null,
        to: after.length ? after[i % after.length] : null,
      };
    });

    return {
      inWater, closed, gasOut, precipitate, solidsIn, solidsOut, liquidOut, dots, target, tMax, selfHeat,
      waterFrom: liquidColor(r), waterTo: liquidColor(p.length ? p : r),
      solidFrom: solidColor(solidsIn), solidTo: solidColor(solidsOut.length ? solidsOut : solidsIn),
    };
  });

  /** Positions / sizes at the current time. */
  readonly scene = computed(() => {
    const t = this.time();
    const s = this.setup();
    const c = this.cond();
    const p = progress(t);
    const act = clamp((t - T.shake) / 0.6) * (1 - 0.85 * smooth((t - T.done) / 1.2));
    const flame = c.heat ? smooth((t - 0.5) / 0.9) * (1 - smooth((t - T.done - 0.3) / 0.9)) : 0;
    const heatUp = smooth((t - T.approach) / (T.done - T.approach));
    const temp = 25 + (s.target - 25) * heatUp;
    const speed = (temp + 273) / 298;
    // particles speed up smoothly with the temperature (integrated clock, no phase jumps)
    const clock = heatClock(t, (s.target - 25) / 298);

    const dots = s.dots.map((d, i) => {
      const changed = p > d.th;
      const sub = changed ? d.to : d.from;
      const fade = clamp(Math.abs(p - d.th) / 0.06);
      const a = Math.min(11, 5 + 3 * (speed - 1));
      return {
        x: d.x + (Math.sin(clock * 1.6 + d.ph) * 0.75 + Math.sin(clock * 0.9 + d.ph * 2.1) * 0.25) * a,
        y: d.y + (Math.cos(clock * 1.3 + d.ph * 1.3) * 0.75 + Math.cos(clock * 0.7 + d.ph * 1.7) * 0.25) * a * 0.8,
        color: sub?.color ?? '#fff',
        opacity: sub ? 0.95 * fade : 0,
        // a soft ring that fades in and out while the particle changes into a product
        ring: p < 1 ? clamp(1 - Math.abs(p - d.th) / 0.05) : 0,
        i,
      };
    });

    // bubbles in the liquid (gas made, boiling, or electrolysis)
    const bubbling = s.inWater && (s.gasOut.length > 0 || (c.heat && s.target >= 90) || c.electric);
    const bubbles = bubbling
      ? Array.from({ length: 22 }, (_, i) => {
          const k = ((t * (0.55 + rnd(i, 6) * 0.4) + rnd(i, 7)) % 1);
          const x0 = c.electric ? CX + (i % 2 ? 15 : -15) : CX + (rnd(i, 8) * 2 - 1) * 85;
          return {
            x: x0 + Math.sin(k * 9 + i) * 3,
            y: BOTTOM - 6 - k * (BOTTOM - 6 - LIQUID_TOP),
            r: 2.5 + rnd(i, 9) * 3 + k * 1.5,
            opacity: act * (1 - k * 0.6),
          };
        })
      : [];

    // gas leaving through the mouth
    const puffs = !s.closed && s.gasOut.length
      ? s.gasOut.flatMap((g, gi) => Array.from({ length: 5 }, (_, i) => {
          const k = ((t * 0.42 + i / 5 + gi * 0.13) % 1);
          return {
            x: CX + Math.sin(k * 5 + i * 2 + gi) * 22 * k + (gi - (s.gasOut.length - 1) / 2) * 16,
            y: NECK_TOP - 4 - k * 70,
            r: 5 + k * 10,
            opacity: act * (1 - k) * 0.75,
            color: g.color ?? '#e5e7eb',
          };
        }))
      : [];

    // precipitate falling and piling up
    const grains = s.precipitate.length
      ? Array.from({ length: 36 }, (_, i) => {
          const t0 = T.shake + rnd(i, 10) * (T.done - T.shake - 0.8);
          const k = smooth((t - t0) / 0.9);
          const restY = BOTTOM - 4 - rnd(i, 11) * 10 * (1 - Math.abs(rnd(i, 12) * 2 - 1));
          return {
            x: CX + (rnd(i, 12) * 2 - 1) * 80,
            y: LIQUID_TOP + 6 + (restY - LIQUID_TOP - 6) * k,
            opacity: t < t0 ? 0 : 1,
            color: s.precipitate[i % s.precipitate.length].color ?? '#f8fafc',
          };
        })
      : [];

    // a solid lump at the bottom that is used up / formed
    const hasSolid = s.solidsIn.length || s.solidsOut.length;
    const lumpScale = !hasSolid ? 0 : s.solidsIn.length && !s.solidsOut.length && s.inWater ? 1 - p : s.solidsIn.length ? 1 : p;
    const lump = hasSolid && lumpScale > 0.02
      ? { scale: lumpScale, color: mix(s.solidFrom, s.solidTo, p) }
      : null;

    // liquid formed in a dry flask: drops on the walls + a thin layer
    const drops = s.liquidOut.length
      ? Array.from({ length: 16 }, (_, i) => {
          const y = 160 + rnd(i, 13) * 110;
          const side = i % 2 ? 1 : -1;
          return { x: CX + side * (halfWidth(y) - 4), y: y + clamp((p - rnd(i, 14)) * 3) * 6, opacity: clamp((p - rnd(i, 14) * 0.8) * 4) };
        })
      : [];
    const layer = s.liquidOut.length ? 14 * p : 0;

    return {
      p, act, flame, temp,
      flicker: 1 + 0.05 * Math.sin(t * 7) + 0.03 * Math.sin(t * 11.3),
      dots, bubbles, puffs, grains, lump, drops, layer,
      layerColor: s.liquidOut.find((x) => x.color)?.color ?? WATER,
      water: mix(s.waterFrom, s.waterTo, p),
      mercury: 300 - ((temp + 10) / (s.tMax + 10)) * 236,
      glow: s.selfHeat && !c.heat ? act : 0,
      // glows and fades instead of blinking on / off
      spark: (c.spark || c.electric) ? smooth((t - T.approach) / 0.4) * (1 - smooth((t - T.rearr + 0.4) / 0.4)) * (0.7 + 0.3 * Math.sin(t * 6)) : 0,
      sun: c.light ? 0.4 + 0.6 * act : 0,
      needle: -60 + 120 * clamp(heatUp * 0.8 + 0.2),
      waves: c.heat ? flame : 0,
    };
  });

  readonly ticks = computed(() => {
    const max = this.setup().tMax;
    const step = max > 300 ? 100 : 50;
    const out: { y: number; v: number }[] = [];
    for (let v = 0; v <= max; v += step) out.push({ y: 300 - ((v + 10) / (max + 10)) * 236, v });
    return out;
  });

  /** What students would notice, for the captions. */
  readonly observations = computed(() => {
    const s = this.setup();
    const c = this.cond();
    const out: string[] = [];
    for (const g of s.gasOut) out.push(s.inWater ? `فقاقيع غاز ${pretty(g.formula)} بتطلع` : `بيتكوّن غاز ${pretty(g.formula)}`);
    for (const x of s.precipitate) out.push(`بيتكوّن راسب ${pretty(x.formula)} وبينزل تحت`);
    if (s.inWater && s.waterFrom !== s.waterTo) out.push('لون المحلول بيتغير');
    if (s.solidsIn.length && s.inWater && !s.solidsOut.length) out.push(`${pretty(s.solidsIn[0].formula)} الصلب بيقل لحد ما يختفي`);
    if (!s.inWater && s.solidFrom !== s.solidTo) out.push('لون المادة الصلبة بيتغير');
    for (const x of s.liquidOut) out.push(`نقط ${pretty(x.formula)} بتظهر على جدار الدورق`);
    if (!c.heat && s.selfHeat === 'hot') out.push('الدورق بيسخن لوحده (التفاعل طارد للحرارة)');
    if (!c.heat && s.selfHeat === 'cold') out.push('الدورق بيبرد (التفاعل ماص للحرارة)');
    if (c.heat) out.push('الترمومتر بيعلى');
    return out.length ? out : ['المواد بتتحول لمواد جديدة'];
  });

  readonly energySource = computed(() => {
    const c = this.cond();
    let s: string;
    if (c.heat) s = `بنسخّن الدورق بموقد بنزن${c.temp !== null ? ` لحد حوالي ${c.temp}°C` : ''}. الحرارة بتخلي الجزيئات تتحرك أسرع وتخبط في بعض بقوة أكبر`;
    else if (c.electric) s = 'بنوصّل بطارية: التيار الكهربي هو اللي بيدّي الطاقة للتفاعل';
    else if (c.spark) s = 'شرارة كهربية صغيرة بتدّي الطاقة اللي التفاعل محتاجها عشان يبدأ';
    else if (c.light) s = 'الضوء بيدّي الطاقة اللي التفاعل محتاجها';
    else s = 'بنخلط المواد ببعض والتفاعل بيبدأ لوحده';
    if (c.catalysts.length) s += `، والعامل الحفاز (${c.catalysts.map((x) => pretty(x)).join(' ، ')}) بيسرّع التفاعل من غير ما يتغير هو نفسه`;
    if (c.pressure) s += `، والضغط العالي (${c.pressure}) بيقرّب الجزيئات من بعض`;
    return s + '.';
  });

  readonly where = computed(() => {
    const s = this.setup();
    return this.products().map((x) => {
      const f = pretty(x.formula, x.charge);
      if (x.phase === 'g') return s.closed ? `غاز ${f} جوه الدورق` : `غاز ${f} طلع من الدورق`;
      if (s.precipitate.includes(x)) return `${f} راسب في القاع`;
      if (x.phase === 'aq') return `${f} ذايب في المحلول`;
      if (x.phase === 'l') return `${f} سائل`;
      return `${f} مادة صلبة`;
    }).join('، ');
  });

  readonly gasNames = computed(() => this.setup().gasOut.map((g) => pretty(g.formula)).join(' + '));
  readonly catalystNames = computed(() => this.cond().catalysts.map((x) => pretty(x)).join(' ، '));

  /** The substance's real color, else the same placeholder color its particles use. */
  colorFor(x: LabSub, all: LabSub[], palette = all === this.products() ? PROD_DOTS : REACT_DOTS) {
    return x.color ?? palette[all.indexOf(x) % palette.length];
  }

  cos(a: number) { return Math.cos(a); }
  sin(a: number) { return Math.sin(a); }
}
