import { Component, computed, input } from '@angular/core';
import { formulaParts } from '../core/equation';

/** Renders "H2SO4" as H₂SO₄ using real <sub> elements. */
@Component({
  selector: 'chem-formula',
  template: `@for (p of parts(); track $index) {
    @if (p.sub) {
      <sub>{{ p.text }}</sub>
    } @else {
      <span>{{ p.text }}</span>
    }
  }`,
  styles: `:host { font-family: var(--formula-font); white-space: nowrap; } sub { font-size: 0.68em; }`,
})
export class Formula {
  readonly value = input.required<string>();
  readonly parts = computed(() => formulaParts(this.value()));
}
