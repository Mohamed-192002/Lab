import { DatePipe } from '@angular/common';
import { Component, HostListener, inject, signal } from '@angular/core';
import { Analysis } from './analysis/analysis';
import { Ask } from './ask/ask';
import { Board } from './board/board';
import { BoardStore } from './core/board-store';
import { ChemApi } from './core/chem-api';
import { BoardDto } from './core/models';
import { Palette } from './palette/palette';

@Component({
  selector: 'app-root',
  imports: [Ask, Palette, Board, Analysis, DatePipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  readonly store = inject(BoardStore);
  private api = inject(ChemApi);

  readonly showBoards = signal(false);
  readonly boards = signal<BoardDto[]>([]);
  readonly toast = signal<{ text: string; error?: boolean } | null>(null);
  readonly saving = signal(false);

  constructor() {
    // open the most recent saved board on start
    this.api.boards().subscribe({
      next: (list) => {
        this.boards.set(list);
        if (list.length) this.store.loadBoard(list[0]);
      },
      error: () => this.notify('الـ API مش شغال — شغّل ChemLab.Api الأول', true),
    });
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.save();
    }
  }

  @HostListener('window:beforeunload', ['$event'])
  onUnload(e: BeforeUnloadEvent) {
    if (this.store.dirty()) e.preventDefault();
  }

  setTitle(v: string) {
    this.store.title.set(v);
    this.store.dirty.set(true);
  }

  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      await this.store.save();
      this.notify('اتحفظت السبورة ✓');
      this.refreshBoards();
    } catch {
      this.notify('الحفظ فشل — اتأكد إن الـ API شغال', true);
    } finally {
      this.saving.set(false);
    }
  }

  newBoard() {
    if (this.store.dirty() && !confirm('فيه تعديلات مش محفوظة، تكمل؟')) return;
    this.store.newBoard();
  }

  toggleBoards() {
    this.showBoards.update((v) => !v);
    if (this.showBoards()) this.refreshBoards();
  }

  open(b: BoardDto) {
    if (this.store.dirty() && !confirm('فيه تعديلات مش محفوظة، تكمل؟')) return;
    this.store.loadBoard(b);
    this.showBoards.set(false);
  }

  remove(b: BoardDto, e: Event) {
    e.stopPropagation();
    if (!confirm(`تمسح "${b.title}" نهائيًا؟`)) return;
    this.api.deleteBoard(b.id).subscribe(() => {
      if (this.store.boardId() === b.id) this.store.newBoard();
      this.refreshBoards();
    });
  }

  private refreshBoards() {
    this.api.boards().subscribe((list) => this.boards.set(list));
  }

  private notify(text: string, error = false) {
    this.toast.set({ text, error });
    setTimeout(() => this.toast.set(null), 2500);
  }
}
