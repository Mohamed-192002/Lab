import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { BoardStore } from '../core/board-store';
import { groupNeedsParens, numRole } from '../core/equation';
import { Line, Token } from '../core/models';
import { CHARGES, CONDITIONS, DIGITS, OPERATORS, STATES } from '../core/palette-data';
import { PaletteItemDirective } from '../palette/palette-item.directive';
import { ReactionAnim } from '../reaction-anim/reaction-anim';
import { Formula } from '../shared/formula';

@Component({
  selector: 'chem-board',
  imports: [PaletteItemDirective, Formula, ReactionAnim],
  templateUrl: './board.html',
  styleUrl: './board.scss',
})
export class Board {
  readonly store = inject(BoardStore);
  private boardEl = viewChild.required<ElementRef<HTMLElement>>('chalk');

  readonly operators = OPERATORS;
  readonly digits = DIGITS;
  readonly states = STATES;
  readonly charges = CHARGES;

  /** Where a dragged item would land. index === -1 means "a new line". */
  readonly dropTarget = signal<{ line: number; index: number } | null>(null);
  readonly overTrash = signal(false);
  readonly editing = signal<number | null>(null);

  readonly conditions = CONDITIONS;
  /** Arrow whose conditions are being edited. */
  readonly condEdit = signal<{ line: number; index: number } | null>(null);
  readonly condField = signal<'above' | 'below'>('above');
  readonly condArrow = signal('→');

  openConditions(li: number, i: number) {
    this.condArrow.set(this.store.lines()[li][i].v);
    this.condField.set('above');
    this.condEdit.set({ line: li, index: i });
  }

  appendCondition(input: HTMLInputElement, v: string) {
    input.value = input.value.trim() ? `${input.value.trim()} , ${v}` : v;
    input.focus();
  }

  saveConditions(above: string, below: string) {
    const e = this.condEdit();
    if (!e) return;
    this.store.setArrowConditions(e.line, e.index, above, below, this.condArrow());
    this.condEdit.set(null);
    this.focusBoard();
  }

  // ---------- rendering helpers ----------

  /** Groups token indexes into species / separators so a wrapped line never splits "2H₂O". */
  chunks(line: Line): { i: number; tk: Token }[][] {
    const out: { i: number; tk: Token }[][] = [];
    let cur: { i: number; tk: Token }[] = [];
    line.forEach((x, i) => {
      if (x.t === 'op' || x.t === 'arrow') {
        if (cur.length) out.push(cur);
        out.push([{ i, tk: x }]);
        cur = [];
      } else {
        cur.push({ i, tk: x });
      }
    });
    if (cur.length) out.push(cur);
    return out;
  }

  isSub(line: Line, i: number) {
    return line[i].t === 'num' && numRole(line, i) === 'sub';
  }

  parens(line: Line, i: number) {
    return groupNeedsParens(line, i);
  }

  chargeLabel(v: string) {
    return v.replace('-', '−');
  }

  // ---------- reaction animation ----------

  /** Line whose reaction animation is open. */
  readonly animLine = signal<number | null>(null);

  readonly animData = computed(() => {
    const li = this.animLine();
    if (li === null) return null;
    const analysis = this.store.analysisFor(li);
    if (!analysis) return null;
    const ai = this.store.completionFor(li)?.suggestions.find((s) => s.exact);
    return {
      analysis,
      arrow: this.store.lines()[li]?.find((t) => t.t === 'arrow') ?? null,
      name: ai?.name ?? null,
      explanation: ai?.explanation ?? null,
    };
  });

  /** Only a full equation (reactants → products) can be animated. */
  canAnimate(li: number) {
    const a = this.store.analysisFor(li);
    return !!a?.isValid && a.reactants.length > 0 && a.products.length > 0;
  }

  closeAnim() {
    this.animLine.set(null);
    this.focusBoard();
  }

  status(li: number): 'ok' | 'off' | 'err' | null {
    const a = this.store.analysisFor(li);
    if (!a) return null;
    if (!a.isValid) return 'err';
    return a.isBalanced ? 'ok' : 'off';
  }

  focusBoard() {
    this.boardEl().nativeElement.focus({ preventScroll: true });
  }

  // ---------- caret / clicks ----------

  onLineClick(e: MouseEvent, li: number) {
    if ((e.target as HTMLElement).closest('.tok, .line-actions, input')) return;
    this.store.setCursor(li, this.store.lines()[li].length);
    this.focusBoard();
  }

  onTokClick(e: MouseEvent, li: number, i: number) {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.store.setCursor(li, e.clientX > r.left + r.width / 2 ? i + 1 : i);
    if (this.store.lines()[li][i].t === 'arrow') {
      this.openConditions(li, i);
      return;
    }
    this.focusBoard();
  }

  // ---------- drag & drop ----------

  onTokDragStart(e: DragEvent, li: number, i: number) {
    this.store.drag.set({ kind: 'move', line: li, index: i });
    e.dataTransfer?.setData('text/plain', this.store.lines()[li][i].v);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  onDragEnd() {
    this.store.drag.set(null);
    this.dropTarget.set(null);
    this.overTrash.set(false);
  }

  onLineDragOver(e: DragEvent, li: number) {
    if (!this.store.drag()) return;
    e.preventDefault();
    const container = (e.currentTarget as HTMLElement).querySelector('.tokens')!;
    const toks = Array.from(container.querySelectorAll<HTMLElement>('.tok'));
    let index = toks.length;
    for (let k = 0; k < toks.length; k++) {
      const r = toks[k].getBoundingClientRect();
      if (e.clientY < r.top) { index = k; break; }
      if (e.clientY <= r.bottom && e.clientX < r.left + r.width / 2) { index = k; break; }
    }
    const cur = this.dropTarget();
    if (cur?.line !== li || cur.index !== index) this.dropTarget.set({ line: li, index });
  }

  onNewLineDragOver(e: DragEvent) {
    if (!this.store.drag()) return;
    e.preventDefault();
    this.dropTarget.set({ line: this.store.lines().length, index: -1 });
  }

  onDrop(e: DragEvent) {
    e.preventDefault();
    const payload = this.store.drag();
    const target = this.dropTarget();
    this.onDragEnd();
    if (!payload || !target) return;

    if (target.index === -1) {
      const last = this.store.lines().length - 1;
      if (payload.kind === 'new') {
        this.store.addLine(last, payload.tokens);
      } else {
        const token = this.store.lines()[payload.line][payload.index];
        this.store.remove(payload.line, payload.index);
        this.store.addLine(this.store.lines().length - 1, [token]);
      }
    } else if (payload.kind === 'new') {
      this.store.insert(payload.tokens, target.line, target.index);
    } else {
      this.store.move(payload.line, payload.index, target.line, target.index);
    }
    this.focusBoard();
  }

  onTrashDragOver(e: DragEvent) {
    if (this.store.drag()?.kind !== 'move') return;
    e.preventDefault();
    this.overTrash.set(true);
    this.dropTarget.set(null);
  }

  onTrashDrop(e: DragEvent) {
    e.preventDefault();
    const payload = this.store.drag();
    this.onDragEnd();
    if (payload?.kind === 'move') this.store.remove(payload.line, payload.index);
  }

  // ---------- keyboard ----------

  onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const s = this.store;
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && e.key.toLowerCase() === 'z') { e.shiftKey ? s.redo() : s.undo(); e.preventDefault(); return; }
    if (ctrl && e.key.toLowerCase() === 'y') { s.redo(); e.preventDefault(); return; }
    if (ctrl) return;

    switch (e.key) {
      case 'ArrowLeft': s.moveCaret(-1); break;
      case 'ArrowRight': s.moveCaret(1); break;
      case 'Home': s.setCursor(s.activeLine(), 0); break;
      case 'End': s.setCursor(s.activeLine(), s.lines()[s.activeLine()].length); break;
      case 'ArrowUp':
        if (s.activeLine() > 0) s.setCursor(s.activeLine() - 1, s.caret());
        break;
      case 'ArrowDown':
        if (s.activeLine() < s.lines().length - 1) s.setCursor(s.activeLine() + 1, s.caret());
        break;
      case 'Backspace': s.backspace(); break;
      case 'Delete': s.deleteForward(); break;
      case 'Enter': s.addLine(); break;
      default:
        if (!this.typeChar(e.key)) return;
    }
    e.preventDefault();
  }

  /** Lets you type straight onto the board: H, a, 2, +, >, (, ... */
  private typeChar(ch: string): boolean {
    const s = this.store;
    const line = s.lines()[s.activeLine()];
    const prev: Token | undefined = line[s.caret() - 1];

    if (/^[A-Z]$/.test(ch)) { s.insert([{ t: 'el', v: ch }]); return true; }
    if (/^[a-z]$/.test(ch)) {
      // second letter of a symbol: N + a → Na
      if (prev?.t === 'el' && prev.v.length === 1 && prev.v !== 'e') {
        s.remove(s.activeLine(), s.caret() - 1);
        s.insert([{ t: 'el', v: prev.v + ch }]);
        return true;
      }
      if (ch === 'e') { s.insert([{ t: 'el', v: 'e' }]); return true; }
      return false;
    }
    if (/^\d$/.test(ch)) { s.insert([{ t: 'num', v: ch }]); return true; }
    const map: Record<string, Token> = {
      '+': { t: 'op', v: '+' },
      '>': { t: 'arrow', v: '→' },
      '=': { t: 'arrow', v: '→' },
      '(': { t: 'paren', v: '(' },
      ')': { t: 'paren', v: ')' },
      '[': { t: 'paren', v: '[' },
      ']': { t: 'paren', v: ']' },
      '.': { t: 'dot', v: '·' },
      '*': { t: 'dot', v: '·' },
    };
    if (map[ch]) { s.insert([map[ch]]); return true; }
    return false;
  }

  // ---------- text editing of a whole line ----------

  startEdit(li: number) {
    this.editing.set(li);
    setTimeout(() => {
      const input = this.boardEl().nativeElement.querySelector<HTMLInputElement>('input.line-edit');
      input?.focus();
      input?.select();
    });
  }

  finishEdit(li: number, value: string, apply: boolean) {
    if (this.editing() !== li) return;
    this.editing.set(null);
    if (apply) this.store.setLineFromText(li, value);
    this.focusBoard();
  }
}
