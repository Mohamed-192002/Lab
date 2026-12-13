import { Component, computed, inject, signal } from '@angular/core';
import { BoardStore } from '../core/board-store';
import { ReactionSuggestion, SpeciesResult } from '../core/models';
import { Formula } from '../shared/formula';

@Component({
  selector: 'chem-analysis',
  imports: [Formula],
  templateUrl: './analysis.html',
  styleUrl: './analysis.scss',
})
export class Analysis {
  readonly store = inject(BoardStore);
  readonly a = this.store.activeAnalysis;
  readonly c = this.store.activeCompletion;
  readonly copied = signal(false);

  readonly totalLeftMass = computed(() => this.sideMass(this.a()?.reactants ?? []));
  readonly totalRightMass = computed(() => this.sideMass(this.a()?.products ?? []));

  private sideMass(list: SpeciesResult[]) {
    return Math.round(list.reduce((s, x) => s + x.molarMass * x.coefficient, 0) * 1000) / 1000;
  }

  charge(n: number) {
    if (!n) return '';
    const abs = Math.abs(n);
    return (abs === 1 ? '' : abs) + (n > 0 ? '+' : '−');
  }

  /** The active line already has this reaction's coefficients, arrow and conditions. */
  lineComplete(s: ReactionSuggestion) {
    const line = this.store.lines()[this.store.activeLine()] ?? [];
    const arrow = line.find((x) => x.t === 'arrow');
    return (
      !!this.a()?.isBalanced &&
      arrow?.v === s.arrow &&
      (arrow.above ?? '') === (s.above ?? '') &&
      (arrow.below ?? '') === (s.below ?? '')
    );
  }

  useSuggestion(s: ReactionSuggestion) {
    this.store.applySuggestion(this.store.activeLine(), s);
  }

  balance() {
    this.store.applyBalance(this.store.activeLine());
  }

  async copy() {
    await navigator.clipboard.writeText(this.store.activeText());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }
}
