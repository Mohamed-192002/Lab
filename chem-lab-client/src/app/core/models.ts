/**
 * One piece on the board.
 *  el     element symbol (H, Na, ...)        grp    polyatomic group / compound (SO4, H2O)
 *  num    digit(s): coefficient or subscript depending on position
 *  op     "+" between species               arrow  → or ⇌
 *  paren  ( ) [ ]                            charge 2+, 3-, + ...
 *  state  (s) (l) (g) (aq)                   dot    hydrate dot ·
 *  gas    ↑ ↓                                cond   condition shown over the arrow (Δ, catalyst) – ignored by analysis
 */
export type TokenType =
  | 'el' | 'grp' | 'num' | 'op' | 'arrow' | 'paren' | 'charge' | 'state' | 'dot' | 'gas' | 'cond';

export interface Token {
  t: TokenType;
  v: string;
  /** Arrow only: reaction conditions written over / under the arrow (catalyst, heat, temperature…).
   *  undefined = never set (may be auto-filled); '' = cleared on purpose. */
  above?: string;
  below?: string;
  /** Client-only identity used for rendering / drag & drop. Not sent to the API. */
  id?: number;
}

export type Line = Token[];

export interface ChemElement {
  number: number;
  symbol: string;
  name: string;
  mass: number;
  category: string;
  group: number;
  period: number;
}

export interface SpeciesResult {
  formula: string;
  coefficient: number;
  charge: number;
  state: string | null;
  atoms: Record<string, number>;
  molarMass: number;
}

export interface AtomBalance {
  element: string;
  left: number;
  right: number;
  balanced: boolean;
}

export interface AnalysisResult {
  isValid: boolean;
  error: string | null;
  arrow: string | null;
  reactants: SpeciesResult[];
  products: SpeciesResult[];
  atoms: AtomBalance[];
  leftCharge: number;
  rightCharge: number;
  isBalanced: boolean;
  balancedCoefficients: number[] | null;
  balancedEquation: string | null;
  balanceMessage: string | null;
}

export interface ReactionSuggestion {
  name: string;
  equation: string;
  arrow: string;
  above: string | null;
  below: string | null;
  explanation: string;
  /** The line already is exactly this reaction (same reactants and products). */
  exact: boolean;
}

/** What the AI proposes for a line (POST /api/chemistry/complete). */
export interface CompletionResult {
  suggestions: ReactionSuggestion[];
  error: string | null;
  cached: boolean;
}

export interface BoardDto {
  id: number;
  title: string;
  lines: Line[];
  createdAt: string;
  updatedAt: string;
}

/** What is being dragged: new tokens from the palette, or an existing token on the board. */
export type DragPayload =
  | { kind: 'new'; tokens: Token[] }
  | { kind: 'move'; line: number; index: number };
