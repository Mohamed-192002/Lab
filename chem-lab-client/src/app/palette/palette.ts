import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { ChemApi } from '../core/chem-api';
import { ChemElement, Token } from '../core/models';
import { CATEGORY_LABELS, COMPOUNDS, IONS } from '../core/palette-data';
import { PaletteItemDirective } from './palette-item.directive';
import { Formula } from '../shared/formula';

interface Cell {
  el: ChemElement;
  row: number;
  col: number;
  tokens: Token[];
}

@Component({
  selector: 'chem-palette',
  imports: [PaletteItemDirective, Formula],
  templateUrl: './palette.html',
  styleUrl: './palette.scss',
})
export class Palette {
  private api = inject(ChemApi);

  readonly tab = signal<'table' | 'ions'>('table');
  readonly hovered = signal<ChemElement | null>(null);
  readonly highlight = signal<string | null>(null);
  readonly search = signal('');

  readonly ions = IONS;
  readonly compounds = COMPOUNDS;
  readonly categories = Object.entries(CATEGORY_LABELS).map(([key, label]) => ({ key, label }));

  private readonly elements = toSignal(this.api.elements().pipe(catchError(() => of(null))), {
    initialValue: undefined,
  });

  readonly loadError = computed(() => this.elements() === null);

  readonly cells = computed<Cell[]>(() =>
    (this.elements() ?? []).map((el) => {
      let row = el.period;
      let col = el.group;
      if (el.category === 'lanthanide') { row = 9; col = 3 + (el.number - 57); }
      if (el.category === 'actinide') { row = 10; col = 3 + (el.number - 89); }
      return { el, row, col, tokens: [{ t: 'el', v: el.symbol }] };
    }),
  );

  isDimmed(el: ChemElement): boolean {
    const q = this.search().trim().toLowerCase();
    if (q && !(el.symbol.toLowerCase().startsWith(q) || el.name.toLowerCase().includes(q) || String(el.number) === q))
      return true;
    const h = this.highlight();
    return !!h && el.category !== h;
  }
}
