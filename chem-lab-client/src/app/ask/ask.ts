import { Component, inject, signal } from '@angular/core';
import { BoardStore } from '../core/board-store';
import { ChemApi } from '../core/chem-api';
import { ReactionSuggestion } from '../core/models';
import { Formula } from '../shared/formula';

/** "اكتب التفاعل اللي عايزه": a reaction described in words is written on the board by the AI. */
@Component({
  selector: 'chem-ask',
  imports: [Formula],
  templateUrl: './ask.html',
  styleUrl: './ask.scss',
})
export class Ask {
  private api = inject(ChemApi);
  private store = inject(BoardStore);

  readonly examples = ['تفاعل المية', 'تحضير الأكسجين في المعمل', 'صدأ الحديد', 'طريقة هابر', 'احتراق الإيثانول'];

  readonly text = signal('');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly results = signal<ReactionSuggestion[]>([]);
  /** Equations already written on the board from this answer. */
  readonly written = signal<ReadonlySet<string>>(new Set());

  ask(text = this.text()) {
    text = text.trim();
    if (!text || this.loading()) return;
    this.text.set(text);
    this.loading.set(true);
    this.error.set(null);
    this.results.set([]);
    this.written.set(new Set());

    this.api.describe(text).subscribe({
      next: (r) => {
        this.loading.set(false);
        this.error.set(r.error);
        this.results.set(r.suggestions);
        // the best match goes straight on the board; the others wait for a click
        if (r.suggestions.length) this.write(r.suggestions[0]);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('مش قادر أوصل للـ API — اتأكد إن ChemLab.Api شغال');
      },
    });
  }

  write(s: ReactionSuggestion) {
    this.store.writeReaction(s);
    this.written.update((w) => new Set(w).add(s.equation));
  }

  /** Writes every result not on the board yet, in order. */
  writeAll() {
    for (const s of this.results()) if (!this.written().has(s.equation)) this.write(s);
  }

  readonly remaining = () => this.results().filter((s) => !this.written().has(s.equation)).length;

  clear() {
    this.results.set([]);
    this.error.set(null);
  }
}
