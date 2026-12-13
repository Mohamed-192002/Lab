using System.Text;
using System.Text.RegularExpressions;

namespace ChemLab.Api.Chemistry;

public class ChemistryFormatException(string message) : Exception(message);

/// <summary>A single species in an equation, e.g. "2Fe2(SO4)3(aq)".</summary>
public record ParsedTerm(int Coefficient, string Formula, Dictionary<string, int> Atoms, int Charge, string? State);

public static partial class FormulaParser
{
    private const string Subscripts = "₀₁₂₃₄₅₆₇₈₉";
    private const string Superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";

    /// <summary>Turns unicode sub/superscripts into plain ASCII: "SO₄²⁻" → "SO4^2-".</summary>
    public static string Normalize(string text)
    {
        var sb = new StringBuilder(text.Length);
        var inSuper = false;
        foreach (var ch in text)
        {
            int sub = Subscripts.IndexOf(ch), sup = Superscripts.IndexOf(ch);
            var isSuper = sup >= 0 || ch is '⁺' or '⁻';
            if (isSuper && !inSuper) sb.Append('^');
            inSuper = isSuper;

            if (sub >= 0) sb.Append((char)('0' + sub));
            else if (sup >= 0) sb.Append((char)('0' + sup));
            else if (ch == '⁺') sb.Append('+');
            else if (ch == '⁻' || ch == '−') sb.Append('-');
            else sb.Append(ch);
        }
        return sb.ToString();
    }

    public static ParsedTerm ParseTerm(string rawTerm)
    {
        var term = Normalize(rawTerm).Trim().TrimEnd('↑', '↓', ' ');
        if (term.Length == 0) throw new ChemistryFormatException("فيه طرف فاضي في المعادلة");

        // State symbol at the end: (s) (l) (g) (aq)
        string? state = null;
        var stateMatch = StateRegex().Match(term);
        if (stateMatch.Success)
        {
            state = stateMatch.Groups[1].Value.ToLowerInvariant();
            term = term[..stateMatch.Index].TrimEnd();
        }

        // Leading coefficient
        var coefMatch = CoefficientRegex().Match(term);
        var coefficient = 1;
        if (coefMatch.Success)
        {
            coefficient = int.Parse(coefMatch.Value);
            if (coefficient == 0) throw new ChemistryFormatException($"المعامل صفر في \"{rawTerm}\"");
            term = term[coefMatch.Length..].TrimStart();
        }

        // Charge at the end: ^2+, ^-, ^+3
        var charge = 0;
        var chargeMatch = ChargeRegex().Match(term);
        if (chargeMatch.Success)
        {
            var digits = chargeMatch.Groups["n1"].Success ? chargeMatch.Groups["n1"].Value : chargeMatch.Groups["n2"].Value;
            var sign = chargeMatch.Groups["s1"].Success ? chargeMatch.Groups["s1"].Value : chargeMatch.Groups["s2"].Value;
            charge = (digits.Length == 0 ? 1 : int.Parse(digits)) * (sign == "-" ? -1 : 1);
            term = term[..chargeMatch.Index];
        }

        var formula = term;
        if (formula.Length == 0)
            throw new ChemistryFormatException(coefMatch.Success
                ? $"الرقم \"{coefMatch.Value}\" مكتوب لوحده من غير عنصر — لازم يجي بعده رمز عنصر (مثلاً {coefMatch.Value}O)"
                : $"\"{rawTerm.Trim()}\" مفيهاش أي عنصر");
        Dictionary<string, int> atoms;
        if (formula is "e" or "e-")
        {
            atoms = [];
            if (charge == 0) charge = -1;
        }
        else
        {
            atoms = ParseFormula(formula);
        }

        return new ParsedTerm(coefficient, formula, atoms, charge, state);
    }

    /// <summary>Counts atoms in a formula such as "Ca(OH)2", "K4[Fe(CN)6]" or "CuSO4·5H2O".</summary>
    public static Dictionary<string, int> ParseFormula(string formula)
    {
        var total = new Dictionary<string, int>();
        foreach (var part in formula.Split(['·', '•', '*', '.'], StringSplitOptions.RemoveEmptyEntries))
        {
            var p = part.Trim();
            var multMatch = CoefficientRegex().Match(p);
            var mult = multMatch.Success ? int.Parse(multMatch.Value) : 1;
            var pos = multMatch.Success ? multMatch.Length : 0;
            var group = ParseGroup(p, ref pos, closing: null);
            if (pos != p.Length) throw new ChemistryFormatException($"رمز غير متوقع '{p[pos]}' في \"{formula}\"");
            Merge(total, group, mult);
        }
        if (total.Count == 0) throw new ChemistryFormatException($"الصيغة \"{formula}\" مفيهاش عناصر");
        return total;
    }

    private static Dictionary<string, int> ParseGroup(string s, ref int pos, char? closing)
    {
        var atoms = new Dictionary<string, int>();
        while (pos < s.Length)
        {
            var ch = s[pos];
            if (closing.HasValue && ch == closing.Value) return atoms;

            if (ch is '(' or '[' or '{')
            {
                var close = ch == '(' ? ')' : ch == '[' ? ']' : '}';
                pos++;
                var inner = ParseGroup(s, ref pos, close);
                if (pos >= s.Length || s[pos] != close)
                    throw new ChemistryFormatException($"قوس '{ch}' مش مقفول في \"{s}\"");
                pos++;
                Merge(atoms, inner, ReadNumber(s, ref pos));
            }
            else if (char.IsAsciiLetterUpper(ch))
            {
                var start = pos++;
                while (pos < s.Length && char.IsAsciiLetterLower(s[pos])) pos++;
                var symbol = s[start..pos];
                if (!PeriodicTable.BySymbol.ContainsKey(symbol))
                    throw new ChemistryFormatException($"العنصر \"{symbol}\" مش موجود في الجدول الدوري");
                Merge(atoms, new() { [symbol] = 1 }, ReadNumber(s, ref pos));
            }
            else if (ch == ' ')
            {
                pos++;
            }
            else
            {
                throw new ChemistryFormatException($"رمز غير متوقع '{ch}' في \"{s}\"");
            }
        }
        if (closing.HasValue) throw new ChemistryFormatException($"قوس مش مقفول في \"{s}\"");
        return atoms;
    }

    private static int ReadNumber(string s, ref int pos)
    {
        var start = pos;
        while (pos < s.Length && char.IsAsciiDigit(s[pos])) pos++;
        return pos == start ? 1 : int.Parse(s[start..pos]);
    }

    private static void Merge(Dictionary<string, int> target, Dictionary<string, int> source, int factor)
    {
        foreach (var (k, v) in source)
            target[k] = target.GetValueOrDefault(k) + v * factor;
    }

    public static double MolarMass(Dictionary<string, int> atoms) =>
        atoms.Sum(a => PeriodicTable.BySymbol[a.Key].Mass * a.Value);

    [GeneratedRegex(@"\((s|l|g|aq)\)$", RegexOptions.IgnoreCase)]
    private static partial Regex StateRegex();

    [GeneratedRegex(@"^\d+")]
    private static partial Regex CoefficientRegex();

    [GeneratedRegex(@"\^(?:(?<n1>\d*)(?<s1>[+-])|(?<s2>[+-])(?<n2>\d*))$")]
    private static partial Regex ChargeRegex();
}
