import { Component, computed, input } from '@angular/core';
import { Conditions } from './conditions';
import { pretty } from './substances';
import { T, clamp, ease, smooth } from './timeline';

const X0 = 120;
const X1 = 820;
const UP = 250; // the hill starts here…
const PEAK = 450; // …tops here…
const DOWN = 650; // …and ends here.

/** Energy profile: reactants → activation energy hill → products, with ΔH and the heat going in / out. */
@Component({
  selector: 'chem-energy-view',
  templateUrl: './energy-view.html',
  styleUrl: './views.scss',
})
export class EnergyView {
  readonly time = input.required<number>();
  readonly step = input.required<number>();
  readonly cond = input.required<Conditions>();
  /** ΔH in kJ, null when unknown. */
  readonly deltaH = input<number | null>(null);
  readonly reactantText = input.required<string>();
  readonly productText = input.required<string>();

  readonly kind = computed<'exo' | 'endo' | 'zero' | 'unknown'>(() => {
    const h = this.deltaH();
    if (h === null) return 'unknown';
    if (Math.abs(h) <= 5) return 'zero';
    return h < 0 ? 'exo' : 'endo';
  });

  readonly levels = computed(() => {
    const h = this.deltaH();
    const mid = 236;
    const d = h === null ? 0 : Math.sign(h) * (Math.abs(h) <= 5 ? 0 : 36 + 100 * (Math.abs(h) / (Math.abs(h) + 400)));
    const yR = mid + d / 2;
    const yP = mid - d / 2;
    const top = Math.min(yR, yP);
    const hasCat = this.cond().catalysts.length > 0;
    return { yR, yP, peak: top - 118, catPeak: top - 58, hasCat };
  });

  private curveY(x: number, peak: number) {
    const { yR, yP } = this.levels();
    if (x < UP) return yR;
    if (x < PEAK) return yR + (peak - yR) * smooth((x - UP) / (PEAK - UP));
    if (x < DOWN) return peak + (yP - peak) * smooth((x - PEAK) / (DOWN - PEAK));
    return yP;
  }

  private path(peak: number) {
    let d = '';
    for (let x = X0; x <= X1; x += 4) d += `${d ? 'L' : 'M'}${x},${this.curveY(x, peak).toFixed(1)} `;
    return d;
  }

  /** The path the reaction takes (with the catalyst when there is one) and the one without it. */
  readonly main = computed(() => { const l = this.levels(); return this.path(l.hasCat ? l.catPeak : l.peak); });
  readonly uncatalyzed = computed(() => (this.levels().hasCat ? this.path(this.levels().peak) : ''));

  readonly scene = computed(() => {
    const t = this.time();
    const l = this.levels();
    const peak = l.hasCat ? l.catPeak : l.peak;
    let x: number;
    if (t < T.approach) x = 150 + 50 * ease(t / T.approach);
    else if (t < T.brk) x = 200 + (PEAK - 200) * ease((t - T.approach) / (T.brk - T.approach));
    else if (t < T.rearr) x = PEAK; // rests on the top while the bonds break (the glow shows it, no shaking)
    else if (t < T.done) x = PEAK + (DOWN - PEAK) * ease((t - T.rearr) / (T.done - T.rearr));
    else x = DOWN + 70 * ease(clamp((t - T.done) / (T.end - T.done)));
    const y = this.curveY(x, peak) - 15;
    const k = this.kind();
    // fade in / out over 0.35 s, with a slow gentle pulse instead of fast blinking
    const win = (a: number, b: number) => smooth((t - a) / 0.35) * (1 - smooth((t - b + 0.35) / 0.35));
    const pulse = 0.8 + 0.2 * Math.sin(t * 4);
    return {
      x, y,
      after: t >= T.rearr,
      heatIn: win(T.approach, T.brk) * pulse,
      heatOut: k === 'exo' ? win(T.rearr, T.done + 0.8) * pulse : 0,
      endoIn: k === 'endo' ? win(T.rearr, T.done) * pulse : 0,
      showEa: clamp((t - T.approach - 0.6) / 0.6),
      showDH: clamp((t - T.done) / 0.6),
      peak,
      boom: win(T.brk, T.rearr),
    };
  });

  readonly dHText = computed(() => {
    const h = this.deltaH();
    if (h === null) return 'ΔH = ؟';
    return `ΔH = ${h > 0 ? '+' : h < 0 ? '−' : ''}${Math.abs(h).toLocaleString('en-US', { maximumFractionDigits: 1 })} kJ`;
  });

  readonly energyWord = computed(() => {
    const c = this.cond();
    if (c.heat) return 'حرارة';
    if (c.electric || c.spark) return 'كهربا';
    if (c.light) return 'ضوء';
    return 'طاقة';
  });

  readonly sourceText = computed(() => {
    const c = this.cond();
    if (c.heat) return '، وده بالظبط دور التسخين (Δ)';
    if (c.spark) return '، والشرارة الكهربية هي اللي بتدّيها الطاقة دي';
    if (c.electric) return '، والتيار الكهربي هو اللي بيدّيها الطاقة دي';
    if (c.light) return '، والضوء هو اللي بيدّيها الطاقة دي';
    return '';
  });

  readonly catalystText = computed(() => this.cond().catalysts.map((x) => pretty(x)).join(' ، '));
  readonly PEAK_X = PEAK;

  cos(a: number) { return Math.cos(a); }
  sin(a: number) { return Math.sin(a); }
}
