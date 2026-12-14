import { Component, DestroyRef, NgZone, computed, inject, input, output, signal } from '@angular/core';
import { formulaParts } from '../core/equation';
import { AnalysisResult, Token } from '../core/models';
import { Formula } from '../shared/formula';
import { readConditions } from './conditions';
import { EnergyView } from './energy-view';
import { InsideView } from './inside-view';
import { LabSub, LabView } from './lab-view';
import { RealView } from './real-view';
import { Pt, buildPlan, chargeText } from './plan';
import { colorOf, phaseOf, pretty, reactionEnthalpy } from './substances';
import { T, clamp, ease } from './timeline';

/** at = where the step starts; show = the moment that pictures it best (used when a step is clicked). */
const STEPS = [
  { at: 0, show: 0 },
  { at: T.approach, show: T.shake + 0.4 },
  { at: T.brk, show: T.rearr - 0.05 },
  { at: T.rearr, show: T.done - 0.5 },
  { at: T.done, show: T.end },
];

export type ViewMode = 'molecules' | 'lab' | 'energy' | 'inside' | 'real';

export const MODES: { id: ViewMode; icon: string; label: string; steps: string[] }[] = [
  { id: 'molecules', icon: '🔬', label: 'الجزيئات', steps: ['المتفاعلات', 'التصادم', 'كسر الروابط', 'روابط جديدة', 'النواتج'] },
  { id: 'lab', icon: '🧪', label: 'في المعمل', steps: ['المواد', 'الطاقة', 'التفاعل شغال', 'النواتج بتزيد', 'النتيجة'] },
  { id: 'energy', icon: '🔥', label: 'الطاقة والحرارة', steps: ['المتفاعلات', 'طاقة التنشيط', 'القمة', 'النزول', 'ΔH'] },
  { id: 'inside', icon: '🎥', label: 'جوه التفاعل', steps: ['جوه الدورق', 'الطاقة بتزيد', 'الخبطة', 'روابط جديدة', 'النواتج'] },
  { id: 'real', icon: '🧫', label: 'مواد حقيقية', steps: ['المواد', 'نبدأ التجربة', 'التفاعل', 'المشاهدات', 'النواتج'] },
];

/** The view picked last, so the next animation opens on it. */
let lastMode: ViewMode = 'molecules';

const lerp = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** Shows a balanced equation as molecules that collide, break apart and regroup into the products. */
@Component({
  selector: 'chem-reaction-anim',
  imports: [Formula, LabView, EnergyView, InsideView, RealView],
  templateUrl: './reaction-anim.html',
  styleUrl: './reaction-anim.scss',
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class ReactionAnim {
  readonly analysis = input.required<AnalysisResult>();
  readonly arrow = input<Token | null>(null);
  /** Reaction name / explanation from the AI, when known. */
  readonly name = input<string | null>(null);
  readonly explanation = input<string | null>(null);
  readonly close = output<void>();

  readonly modes = MODES;
  readonly mode = signal<ViewMode>(lastMode);
  readonly stepLabels = computed(() => MODES.find((m) => m.id === this.mode())!.steps);
  readonly end = T.end;
  readonly plan = computed(() => buildPlan(this.analysis()));

  readonly inWater = computed(() => this.labSubs().r.some((x) => x.phase === 'aq' || x.phase === 'l'));

  /** Coefficients the views use (the balanced ones when the line isn't balanced). */
  readonly coefs = computed(() => ({
    r: this.plan().reactantList.map((x) => x.n),
    p: this.plan().productList.map((x) => x.n),
  }));

  readonly cond = computed(() => readConditions(this.above(), this.below()));

  /** Every substance with its coefficient and (written or guessed) state; electrons left out. */
  private readonly substances = computed(() => {
    const a = this.analysis();
    const c = this.coefs();
    const inWater = a.reactants.some((s) => s.state === 'aq' || s.state === 'l' || s.formula === 'H2O');
    const side = (list: typeof a.reactants, n: number[], product: boolean) =>
      list.map((s, i) => ({ s, n: n[i], phase: phaseOf(s, inWater), product })).filter((x) => Object.keys(x.s.atoms).length);
    return [...side(a.reactants, c.r, false), ...side(a.products, c.p, true)];
  });

  readonly deltaH = computed(() => (this.plan().error ? null : reactionEnthalpy(this.substances())));

  readonly labSubs = computed(() => {
    const toLab = (product: boolean): LabSub[] => this.substances().filter((x) => x.product === product)
      .map(({ s, n, phase }) => ({ formula: s.formula, charge: s.charge, n, phase, color: colorOf(s) }));
    return { r: toLab(false), p: toLab(true) };
  });

  private sideText(list: { formula: string; charge: number; n: number }[]) {
    return list.map((x) => `${x.n > 1 ? x.n : ''}${pretty(x.formula, x.charge)}`).join(' + ');
  }
  readonly reactantText = computed(() => this.sideText(this.plan().reactantList));
  readonly productText = computed(() => this.sideText(this.plan().productList));

  setMode(m: ViewMode) {
    this.mode.set(m);
    lastMode = m;
    this.replay();
  }

  readonly time = signal(0);
  readonly playing = signal(true);
  readonly speed = signal(1);

  readonly arrowGlyph = computed(() => this.arrow()?.v ?? this.analysis().arrow ?? '→');
  readonly above = computed(() => this.arrow()?.above || '');
  readonly below = computed(() => this.arrow()?.below || '');
  readonly heated = computed(() => this.cond().heat);
  readonly conditions = computed(() => this.cond().text);

  readonly step = computed(() => {
    const t = this.time();
    let s = 0;
    STEPS.forEach((x, i) => { if (t >= x.at) s = i; });
    return s;
  });

  /** Positions and opacities of everything at the current time. */
  readonly frame = computed(() => {
    const p = this.plan();
    const t = this.time();
    const r = p.r;
    const shakeOn = t >= T.shake && t < T.brk;
    const atoms = p.atoms.map((a, i) => {
      let pt: Pt;
      if (t < T.approach) pt = a.from;
      else if (t < T.shake) pt = lerp(a.from, a.near, ease((t - T.approach) / (T.shake - T.approach)));
      else if (t < T.brk) {
        const amp = r * 0.22 * Math.sin(((t - T.shake) / (T.brk - T.shake)) * Math.PI);
        pt = { x: a.near.x + Math.sin(t * 38 + i * 1.7) * amp, y: a.near.y + Math.cos(t * 33 + i * 2.3) * amp };
      } else if (t < T.rearr) pt = lerp(a.near, a.spread, ease((t - T.brk) / (T.rearr - T.brk)));
      else pt = lerp(a.spread, a.to, ease(clamp((t - T.rearr - a.delay) / (T.done - T.rearr - 0.6))));
      return { ...pt, a };
    });
    const oldBonds = 1 - clamp((t - T.brk) / 0.7);
    const newBonds = clamp((t - (T.done - 0.7)) / 0.8);
    const line = (x: number, y: number) => ({ x1: atoms[x].x, y1: atoms[x].y, x2: atoms[y].x, y2: atoms[y].y });
    return {
      atoms,
      oldBonds,
      newBonds,
      bondsBefore: oldBonds > 0 ? p.reactants.flatMap((m) => m.bonds.map(([x, y]) => line(x, y))) : [],
      bondsAfter: newBonds > 0 ? p.products.flatMap((m) => m.bonds.map(([x, y]) => line(x, y))) : [],
      labelsBefore: 1 - clamp((t - T.approach) / 0.6),
      labelsAfter: clamp((t - T.done) / 0.6),
      glow: this.heated() ? clamp(Math.sin(clamp((t - T.approach) / (T.rearr - T.approach)) * Math.PI)) : 0,
      flash: shakeOn ? 0.5 + 0.5 * Math.sin(t * 20) : 0,
    };
  });

  constructor() {
    const zone = inject(NgZone);
    let id = 0;
    let last = 0;
    // runs outside Angular: setting the signals is enough to refresh the view
    zone.runOutsideAngular(() => {
      const tick = (ts: number) => {
        if (last && this.playing()) {
          const t = this.time() + ((ts - last) / 1000) * this.speed();
          if (t >= T.end) {
            this.time.set(T.end);
            this.playing.set(false);
          } else this.time.set(t);
        }
        last = ts;
        id = requestAnimationFrame(tick);
      };
      id = requestAnimationFrame(tick);
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(id));
  }

  toggle() {
    if (this.playing()) return this.playing.set(false);
    if (this.time() >= T.end) this.time.set(0);
    this.playing.set(true);
  }

  replay() {
    this.time.set(0);
    this.playing.set(true);
  }

  goTo(i: number) {
    this.time.set(STEPS[i].show);
    this.playing.set(false);
  }

  seek(v: string) {
    this.time.set(+v);
    this.playing.set(false);
  }

  setSpeed(v: string) {
    this.speed.set(+v);
  }

  parts(formula: string) {
    return formulaParts(formula);
  }

  charge(c: number) {
    return chargeText(c);
  }
}
