import { Directive, HostListener, inject, input } from '@angular/core';
import { BoardStore } from '../core/board-store';
import { Token } from '../core/models';

/** Makes any element a palette source: drag it onto the board, or click to insert at the caret. */
@Directive({
  selector: '[chemPaletteItem]',
  host: { draggable: 'true', role: 'button', tabindex: '0' },
})
export class PaletteItemDirective {
  readonly chemPaletteItem = input.required<Token[]>();
  private store = inject(BoardStore);

  @HostListener('dragstart', ['$event'])
  onDragStart(e: DragEvent) {
    const tokens = this.chemPaletteItem();
    this.store.drag.set({ kind: 'new', tokens });
    e.dataTransfer?.setData('text/plain', tokens.map((x) => x.v).join(''));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  }

  @HostListener('dragend')
  onDragEnd() {
    this.store.drag.set(null);
  }

  @HostListener('click')
  @HostListener('keydown.enter')
  onClick() {
    this.store.insert(this.chemPaletteItem());
  }
}
