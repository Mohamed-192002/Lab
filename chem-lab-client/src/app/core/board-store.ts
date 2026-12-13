import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ChemApi } from './chem-api';
import { applyCoefficients, lineToText, stripIds, textToLine, tok, withIds } from './equation';
import { AnalysisResult, BoardDto, CompletionResult, DragPayload, Line, ReactionSuggestion, Token } from './models';

/** All board state: lines, caret, undo history, saved-board info and analysis cache. */
@Injectable({ providedIn: 'root' })
export class BoardStore {
  private api = inject(ChemApi);

  readonly lines = signal<Line[]>([[]]);
  readonly activeLine = signal(0);
  /** Insertion point inside the active line (0..length). */
  readonly caret = signal(0);

  /** Current drag & drop payload (dataTransfer isn't readable during dragover). */
  readonly drag = signal<DragPayload | null>(null);

  readonly boardId = signal<number | null>(null);
  readonly title = signal('سبورة جديدة');
  readonly dirty = signal(false);

  private undoStack: Line[][] = [];
  private redoStack: Line[][] = [];
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);

  /** Analysis results keyed by equation text, so each line is analyzed once. */
  private readonly analysisCache = signal<Record<string, AnalysisResult>>({});
  private pending = new Set<string>();

  readonly lineTexts = computed(() => this.lines().map(lineToText));
  readonly activeText = computed(() => this.lineTexts()[this.activeLine()] ?? '');
  readonly activeAnalysis = computed(() => this.analysisFor(this.activeLine()));

  /** AI answers (products + conditions) keyed by equation text. */
  private readonly completionCache = signal<Record<string, CompletionResult>>({});
  /** Texts currently being asked to the AI (to show a loading state). */
  readonly completing = signal<ReadonlySet<string>>(new Set());
  readonly activeCompletion = computed(() => this.completionFor(this.activeLine()));
  readonly activeCompleting = computed(() => this.completing().has(this.activeText()));

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const texts = this.lineTexts();
      clearTimeout(timer);
      timer = setTimeout(() => this.analyzeMissing(texts), 350);
    });
    // once a line stops changing and parses, ask the AI what reaction it is
    let aiTimer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.analysisCache();
      this.lineTexts();
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => untracked(() => this.completeMissing()), 1200);
    });
    // when an AI answer arrives (or the toggle is turned on), write its conditions over the arrow
    effect(() => {
      this.completionCache();
      this.lineTexts();
      if (this.autoConditions()) untracked(() => this.autoFill());
    });
  }

  analysisFor(lineIndex: number): AnalysisResult | null {
    const text = this.lineTexts()[lineIndex];
    return text ? (this.analysisCache()[text] ?? null) : null;
  }

  private analyzeMissing(texts: string[]) {
    for (const text of new Set(texts)) {
      if (!text || this.analysisCache()[text] || this.pending.has(text)) continue;
      this.pending.add(text);
      this.api.analyze(text).subscribe({
        next: (r) => this.analysisCache.update((c) => ({ ...c, [text]: r })),
        complete: () => this.pending.delete(text),
        error: () => this.pending.delete(text),
      });
    }
  }

  completionFor(lineIndex: number): CompletionResult | null {
    const text = this.lineTexts()[lineIndex];
    return text ? (this.completionCache()[text] ?? null) : null;
  }

  private completeMissing() {
    const texts = new Set(this.lineTexts());
    for (const text of texts) {
      const a = this.analysisCache()[text];
      // only ask when the line parses (complete, or at least has reactants)
      if (!text || !a || !(a.isValid || a.reactants.length) || this.completionCache()[text] || this.completing().has(text)) continue;
      this.completing.update((s) => new Set(s).add(text));
      const done = () => this.completing.update((s) => { const n = new Set(s); n.delete(text); return n; });
      this.api.complete(text).subscribe({
        next: (r) => {
          this.completionCache.update((c) => ({ ...c, [text]: r }));
          // an error (free quota used up, AI busy…) is shown, then forgotten so the line is asked again later
          if (r.error) setTimeout(() => this.completionCache.update((c) => { const n = { ...c }; delete n[text]; return n; }), 60_000);
        },
        complete: done,
        error: () => {
          done();
          this.completionCache.update((c) => ({ ...c, [text]: { suggestions: [], error: 'مش قادر أوصل للـ API', cached: false } }));
        },
      });
    }
  }

  // ---------------- history ----------------

  private commit(next: Line[]) {
    this.undoStack.push(this.lines());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.lines.set(next);
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.lines());
    this.lines.set(prev);
    this.clampCursor();
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.lines());
    this.lines.set(next);
    this.clampCursor();
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  private syncHistoryFlags() {
    this.canUndo.set(this.undoStack.length > 0);
    this.canRedo.set(this.redoStack.length > 0);
  }

  private clampCursor() {
    const lines = this.lines();
    const li = Math.min(this.activeLine(), lines.length - 1);
    this.activeLine.set(Math.max(0, li));
    this.caret.set(Math.min(this.caret(), lines[this.activeLine()]?.length ?? 0));
  }

  // ---------------- cursor ----------------

  setCursor(line: number, caret: number) {
    this.activeLine.set(line);
    this.caret.set(Math.max(0, Math.min(caret, this.lines()[line]?.length ?? 0)));
  }

  moveCaret(delta: number) {
    this.setCursor(this.activeLine(), this.caret() + delta);
  }

  // ---------------- editing ----------------

  /** Inserts tokens at (line, index); defaults to the caret. */
  insert(tokens: Token[], line = this.activeLine(), index = this.caret()) {
    // Conditions (Δ, catalysts…) don't become tokens: they go over the nearest arrow.
    if (tokens.length && tokens.every((x) => x.t === 'cond')) {
      this.addConditionNear(line, index, tokens.map((x) => x.v).join(' '));
      return;
    }
    const fresh = withIds(tokens);
    const next = this.lines().map((l, i) => (i === line ? [...l.slice(0, index), ...fresh, ...l.slice(index)] : l));
    this.commit(next);
    this.setCursor(line, index + fresh.length);
  }

  /** Moves one token to another place (possibly another line). */
  move(fromLine: number, fromIndex: number, toLine: number, toIndex: number) {
    const lines = this.lines().map((l) => [...l]);
    const [token] = lines[fromLine].splice(fromIndex, 1);
    if (!token) return;
    if (fromLine === toLine && toIndex > fromIndex) toIndex--;
    if (fromLine === toLine && toIndex === fromIndex) return;
    lines[toLine].splice(toIndex, 0, token);
    this.commit(lines);
    this.setCursor(toLine, toIndex + 1);
  }

  remove(line: number, index: number) {
    const next = this.lines().map((l, i) => (i === line ? l.filter((_, k) => k !== index) : l));
    this.commit(next);
    if (line === this.activeLine() && index < this.caret()) this.caret.update((c) => c - 1);
  }

  backspace() {
    if (this.caret() > 0) this.remove(this.activeLine(), this.caret() - 1);
    else if (this.activeLine() > 0 && this.lines()[this.activeLine()].length === 0) this.removeLine(this.activeLine());
  }

  deleteForward() {
    if (this.caret() < (this.lines()[this.activeLine()]?.length ?? 0)) this.remove(this.activeLine(), this.caret());
  }

  addLine(after = this.activeLine(), tokens: Token[] = []) {
    const next = [...this.lines()];
    next.splice(after + 1, 0, withIds(tokens));
    this.commit(next);
    this.setCursor(after + 1, tokens.length);
  }

  removeLine(index: number) {
    const next = this.lines().filter((_, i) => i !== index);
    this.commit(next.length ? next : [[]]);
    const li = Math.min(index, this.lines().length - 1);
    this.setCursor(li, this.lines()[li].length);
  }

  duplicateLine(index: number) {
    this.addLine(index, this.lines()[index]);
  }

  clearLine(index: number) {
    this.commit(this.lines().map((l, i) => (i === index ? [] : l)));
    this.setCursor(index, 0);
  }

  setLineFromText(index: number, text: string) {
    const tokens = textToLine(text);
    this.commit(this.lines().map((l, i) => (i === index ? tokens : l)));
    this.setCursor(index, tokens.length);
  }

  // ---------------- reaction conditions ----------------

  /** Auto-fill conditions over the arrow when the line is a known reaction. */
  readonly autoConditions = signal(localStorage.getItem('chem.autoConditions') !== 'off');

  toggleAutoConditions() {
    this.autoConditions.update((v) => !v);
    localStorage.setItem('chem.autoConditions', this.autoConditions() ? 'on' : 'off');
  }

  arrowIndex(line: number): number {
    return this.lines()[line]?.findIndex((x) => x.t === 'arrow') ?? -1;
  }

  setArrowConditions(line: number, index: number, above: string, below: string, arrow?: string) {
    this.commit(
      this.lines().map((l, i) =>
        i !== line ? l : l.map((x, k) => (k === index ? { ...x, above: above.trim(), below: below.trim(), v: arrow ?? x.v } : x)),
      ),
    );
  }

  private addConditionNear(line: number, index: number, text: string) {
    const l = this.lines()[line];
    const arrows = l.map((x, k) => (x.t === 'arrow' ? k : -1)).filter((k) => k >= 0);
    if (!arrows.length) {
      // no arrow yet: insert one carrying the condition
      const fresh = [tok('arrow', '→', { above: text })];
      this.commit(this.lines().map((x, i) => (i === line ? [...x.slice(0, index), ...fresh, ...x.slice(index)] : x)));
      this.setCursor(line, index + 1);
      return;
    }
    const target = arrows.reduce((a, b) => (Math.abs(b - index) < Math.abs(a - index) ? b : a));
    const arrow = l[target];
    const above = arrow.above ? `${arrow.above} , ${text}` : text;
    this.setArrowConditions(line, target, above, arrow.below ?? '');
  }

  /**
   * Completes a line from a known reaction: products, coefficients and the conditions over the arrow.
   * If the line already has exactly these species, its own tokens (states, groups) are kept.
   */
  applySuggestion(line: number, s: ReactionSuggestion) {
    const a = this.analysisFor(line);
    let tokens: Line | null = null;
    if (s.exact && a?.balancedCoefficients) tokens = applyCoefficients(this.lines()[line], a.balancedCoefficients);
    if (s.exact && !tokens && a?.isBalanced) tokens = this.lines()[line];
    tokens ??= textToLine(s.equation);

    tokens = tokens.map((x) =>
      x.t === 'arrow' ? { ...x, v: s.arrow, above: s.above ?? '', below: s.below ?? '' } : x,
    ).filter((x) => x.t !== 'cond');
    this.commit(this.lines().map((l, i) => (i === line ? tokens! : l)));
    this.setCursor(line, tokens.length);
  }

  /**
   * Writes a reaction the AI found from a description ("تفاعل المية") on the board, with its conditions:
   * on the current line if it is empty, otherwise on a new line at the end.
   */
  writeReaction(s: ReactionSuggestion) {
    const tokens = withIds(
      textToLine(s.equation).map((x) =>
        x.t === 'arrow' ? { ...x, v: s.arrow, above: s.above ?? '', below: s.below ?? '' } : x,
      ),
    );
    // We already know what this line is, so it isn't sent to the AI again.
    const text = lineToText(tokens);
    this.completionCache.update((c) =>
      c[text] ? c : { ...c, [text]: { suggestions: [{ ...s, exact: true }], error: null, cached: true } },
    );

    const li = this.activeLine();
    if (!this.lines()[li]?.length) {
      this.commit(this.lines().map((l, i) => (i === li ? tokens : l)));
      this.setCursor(li, tokens.length);
    } else {
      this.addLine(this.lines().length - 1, tokens);
    }
  }

  /** Silently writes conditions over arrows that never had any, for lines that are known reactions. */
  private autoFill() {
    if (!this.autoConditions()) return;
    const lines = this.lines();
    let changed = false;
    const next = lines.map((l, li) => {
      const s = this.completionFor(li)?.suggestions.find((x) => x.exact);
      const k = l.findIndex((x) => x.t === 'arrow');
      if (!s || k < 0 || !(s.above || s.below)) return l;
      const arrow = l[k];
      if (arrow.above !== undefined || arrow.below !== undefined) return l;
      changed = true;
      return l.map((x, i) => (i === k ? { ...x, v: s.arrow, above: s.above ?? '', below: s.below ?? '' } : x));
    });
    if (changed) {
      this.lines.set(next);
      this.dirty.set(true);
    }
  }

  /** Writes the balanced coefficients into the line. */
  applyBalance(index: number) {
    const a = this.analysisFor(index);
    if (!a?.balancedCoefficients) return;
    const balanced = applyCoefficients(this.lines()[index], a.balancedCoefficients);
    if (balanced) {
      this.commit(this.lines().map((l, i) => (i === index ? balanced : l)));
      this.setCursor(index, balanced.length);
    } else if (a.balancedEquation) {
      this.setLineFromText(index, a.balancedEquation);
    }
  }

  // ---------------- saved boards ----------------

  newBoard() {
    this.undoStack = [];
    this.redoStack = [];
    this.syncHistoryFlags();
    this.lines.set([[]]);
    this.boardId.set(null);
    this.title.set('سبورة جديدة');
    this.dirty.set(false);
    this.setCursor(0, 0);
  }

  loadBoard(b: BoardDto) {
    this.undoStack = [];
    this.redoStack = [];
    this.syncHistoryFlags();
    const lines = (b.lines?.length ? b.lines : [[]]).map(withIds);
    this.lines.set(lines);
    this.boardId.set(b.id);
    this.title.set(b.title);
    this.dirty.set(false);
    this.setCursor(0, lines[0].length);
  }

  save() {
    const lines = stripIds(this.lines());
    const id = this.boardId();
    const req = id ? this.api.updateBoard(id, this.title(), lines) : this.api.createBoard(this.title(), lines);
    return new Promise<BoardDto>((resolve, reject) =>
      req.subscribe({
        next: (b) => {
          this.boardId.set(b.id);
          this.dirty.set(false);
          resolve(b);
        },
        error: reject,
      }),
    );
  }
}
