import { Line, Token, TokenType } from './models';

let nextId = 1;

export function tok(t: TokenType, v: string, extra?: Pick<Token, 'above' | 'below'>): Token {
  const token: Token = { t, v, id: nextId++ };
  if (extra?.above !== undefined) token.above = extra.above;
  if (extra?.below !== undefined) token.below = extra.below;
  return token;
}

export function withIds(line: Token[]): Token[] {
  return line.map((x) => tok(x.t, x.v, x));
}

export function stripIds(lines: Line[]): Line[] {
  return lines.map((l) => l.map(({ id, ...rest }) => rest));
}

const TERM_BREAKERS: TokenType[] = ['op', 'arrow', 'dot', 'cond'];

/** A number is a coefficient at the start of a term, otherwise a subscript. */
export function numRole(line: Line, i: number): 'coef' | 'sub' {
  for (let k = i - 1; k >= 0; k--) {
    const prev = line[k];
    if (prev.t === 'num') continue;
    if (TERM_BREAKERS.includes(prev.t)) return 'coef';
    if (prev.t === 'paren' && (prev.v === '(' || prev.v === '[')) return 'coef';
    return 'sub';
  }
  return 'coef';
}

/** A group followed directly by a subscript needs brackets: Al2(SO4)3. */
export function groupNeedsParens(line: Line, i: number): boolean {
  return line[i].t === 'grp' && line[i + 1]?.t === 'num' && /[A-Z].*[A-Z0-9]/.test(line[i].v);
}

/**
 * Splits "SO4" into renderable parts: S, O, 4(sub). A number is a subscript only right after
 * a letter or a closing bracket, so "5H2O", "450°C" and "40%" stay normal size.
 */
export function formulaParts(formula: string): { text: string; sub: boolean }[] {
  return (formula.match(/\d+|[^\d]+/g) ?? []).map((text, i, all) => ({
    text,
    sub: /^\d+$/.test(text) && i > 0 && /[A-Za-z)\]]$/.test(all[i - 1]),
  }));
}

/** Serializes a board line into the plain-text form the API understands. */
export function lineToText(line: Line): string {
  return line
    .map((x, i) => {
      switch (x.t) {
        case 'grp':
          return groupNeedsParens(line, i) ? `(${x.v})` : x.v;
        case 'op':
          return ' + ';
        case 'arrow':
          return x.v === '⇌' ? ' <=> ' : ' -> ';
        case 'charge':
          return '^' + x.v;
        case 'dot':
          return '·';
        case 'cond':
          return '';
        default:
          return x.v;
      }
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/** Parses typed text such as "2H2 + O2 -> 2H2O", "Fe^3+ + e^-", "CuSO4·5H2O(s)" into tokens. */
export function textToLine(input: string): Line {
  // unicode sub/superscripts → ascii
  let s = '';
  let inSup = false;
  for (const ch of input) {
    const sub = SUB.indexOf(ch);
    const sup = SUP.indexOf(ch);
    const isSup = sup >= 0 || ch === '⁺' || ch === '⁻';
    if (isSup && !inSup) s += '^';
    inSup = isSup;
    if (sub >= 0) s += String(sub);
    else if (sup >= 0) s += String(sup);
    else if (ch === '⁺') s += '+';
    else if (ch === '⁻' || ch === '−') s += '-';
    else s += ch;
  }

  const out: Line = [];
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    let m: RegExpMatchArray | null;

    if (/^\s/.test(rest)) { i++; continue; }

    if ((m = rest.match(/^(<=>|<->|⇌|⟷)/))) { out.push(tok('arrow', '⇌')); i += m[0].length; continue; }
    if ((m = rest.match(/^(->|→|⟶|=)/))) { out.push(tok('arrow', '→')); i += m[0].length; continue; }
    if ((m = rest.match(/^\^(\d*[+-]|[+-]\d*)/))) {
      const raw = m[1];
      const sign = raw.includes('-') ? '-' : '+';
      const digits = raw.replace(/[+-]/, '');
      out.push(tok('charge', (digits === '1' ? '' : digits) + sign));
      i += m[0].length;
      continue;
    }
    if ((m = rest.match(/^\((s|l|g|aq)\)/i))) { out.push(tok('state', `(${m[1].toLowerCase()})`)); i += m[0].length; continue; }
    if ((m = rest.match(/^[A-Z][a-z]?/))) { out.push(tok('el', m[0])); i += m[0].length; continue; }
    if ((m = rest.match(/^e(?![a-z])/))) { out.push(tok('el', 'e')); i += 1; continue; }
    if ((m = rest.match(/^\d+/))) { out.push(tok('num', m[0])); i += m[0].length; continue; }

    const ch = s[i];
    if (ch === '+') out.push(tok('op', '+'));
    else if ('()[]'.includes(ch)) out.push(tok('paren', ch));
    else if ('·•*.'.includes(ch)) out.push(tok('dot', '·'));
    else if (ch === '↑' || ch === '↓') out.push(tok('gas', ch));
    else if (ch === 'Δ') out.push(tok('cond', 'Δ'));
    i++;
  }
  return out;
}

/**
 * Replaces the coefficient of every species in the line, keeping everything else
 * (groups, states, conditions) untouched. Returns null if the line shape doesn't match.
 */
export function applyCoefficients(line: Line, coefs: number[]): Line | null {
  const terms: Token[][] = [[]];
  const separators: Token[] = [];
  for (const x of line) {
    if (x.t === 'op' || x.t === 'arrow') {
      separators.push(x);
      terms.push([]);
    } else {
      terms[terms.length - 1].push(x);
    }
  }
  if (terms.length !== coefs.length) return null;

  const result: Line = [];
  terms.forEach((term, k) => {
    let start = 0;
    while (start < term.length && term[start].t === 'cond') start++;
    let end = start;
    while (end < term.length && term[end].t === 'num') end++;
    const coef = coefs[k] === 1 ? [] : [tok('num', String(coefs[k]))];
    result.push(...term.slice(0, start), ...coef, ...term.slice(end));
    if (k < separators.length) result.push(separators[k]);
  });
  return result;
}
