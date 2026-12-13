using System.Numerics;
using System.Text;
using System.Text.RegularExpressions;

namespace ChemLab.Api.Chemistry;

public record SpeciesResult(string Formula, int Coefficient, int Charge, string? State,
    Dictionary<string, int> Atoms, double MolarMass);

public record AtomBalance(string Element, int Left, int Right, bool Balanced);

public record AnalysisResult(
    bool IsValid,
    string? Error,
    string? Arrow,
    List<SpeciesResult> Reactants,
    List<SpeciesResult> Products,
    List<AtomBalance> Atoms,
    int LeftCharge,
    int RightCharge,
    bool IsBalanced,
    List<int>? BalancedCoefficients,
    string? BalancedEquation,
    string? BalanceMessage);

public static partial class EquationAnalyzer
{
    public static AnalysisResult Analyze(string equation)
    {
        try
        {
            return AnalyzeCore(equation);
        }
        catch (ChemistryFormatException ex)
        {
            return Invalid(ex.Message, null, []);
        }
    }

    private static AnalysisResult Invalid(string error, string? arrow, List<ParsedTerm> reactants) =>
        new(false, error, arrow, reactants.Select(ToResult).ToList(), [], [], 0, 0, false, null, null, null);

    /// <summary>Parses whatever the user wrote so far. Products are empty when the equation is incomplete.</summary>
    public static (List<ParsedTerm> Reactants, List<ParsedTerm> Products, string? Arrow) ParsePartial(string equation)
    {
        var (left, right, arrow) = SplitText(FormulaParser.Normalize(equation ?? "").Trim());
        var reactants = ParseSide(left, "المتفاعلات");
        var products = string.IsNullOrWhiteSpace(right) ? [] : ParseSide(right, "النواتج");
        return (reactants, products, arrow);
    }

    private static (string Left, string Right, string? Arrow) SplitText(string text)
    {
        var matches = ArrowRegex().Matches(text);
        if (matches.Count > 1) throw new ChemistryFormatException("المعادلة فيها أكتر من سهم");
        if (matches.Count == 0) return (text, "", null);
        var m = matches[0];
        var arrow = m.Value.Trim() is "<=>" or "<->" or "⇌" or "⟷" ? "⇌" : "→";
        return (text[..m.Index], text[(m.Index + m.Length)..], arrow);
    }

    /// <summary>Identity of a species by its composition, so Ca(OH)2 and CaO2H2 are the same thing.</summary>
    public static string SpeciesKey(ParsedTerm t) =>
        string.Join(",", t.Atoms.OrderBy(a => a.Key, StringComparer.Ordinal).Select(a => a.Key + a.Value)) + "|" + t.Charge;

    /// <summary>"2KClO3 → 2KCl + 3O2" from the species and their balanced coefficients.</summary>
    public static string FormatEquation(List<ParsedTerm> reactants, List<ParsedTerm> products, IList<int> coefs, string arrow)
    {
        var all = reactants.Concat(products).ToList();
        string Side(IEnumerable<int> idx) => string.Join(" + ", idx.Select(i => Display(all[i], coefs[i])));
        return $"{Side(Enumerable.Range(0, reactants.Count))} {arrow} {Side(Enumerable.Range(reactants.Count, products.Count))}";
    }

    private static AnalysisResult AnalyzeCore(string equation)
    {
        var text = FormulaParser.Normalize(equation ?? "").Trim();
        if (text.Length == 0) throw new ChemistryFormatException("اكتب معادلة الأول");

        var (left, right, arrow) = SplitText(text);
        var reactants = ParseSide(left, "المتفاعلات");

        if (arrow is null || string.IsNullOrWhiteSpace(right))
            return Invalid("المعادلة ناقصة — الـ AI هيقترح النواتج والشروط", arrow, reactants);

        var products = ParseSide(right, "النواتج");

        var atoms = CountAtoms(reactants, products);
        int leftCharge = reactants.Sum(r => r.Coefficient * r.Charge),
            rightCharge = products.Sum(p => p.Coefficient * p.Charge);
        var isBalanced = atoms.All(a => a.Balanced) && leftCharge == rightCharge;

        var (coefs, message) = Balance(reactants, products);
        var balancedEquation = coefs is null ? null : FormatEquation(reactants, products, coefs, arrow);

        return new AnalysisResult(true, null, arrow,
            reactants.Select(ToResult).ToList(), products.Select(ToResult).ToList(),
            atoms, leftCharge, rightCharge, isBalanced, coefs, balancedEquation, message);
    }

    private static List<ParsedTerm> ParseSide(string side, string label)
    {
        var parts = PlusRegex().Split(side).Select(p => p.Trim()).ToList();
        if (parts.All(p => p.Length == 0)) throw new ChemistryFormatException($"ناحية {label} فاضية");
        return parts.Select(FormulaParser.ParseTerm).ToList();
    }

    private static List<AtomBalance> CountAtoms(List<ParsedTerm> reactants, List<ParsedTerm> products)
    {
        static Dictionary<string, int> Sum(IEnumerable<ParsedTerm> terms)
        {
            var d = new Dictionary<string, int>();
            foreach (var t in terms)
            foreach (var (el, n) in t.Atoms)
                d[el] = d.GetValueOrDefault(el) + n * t.Coefficient;
            return d;
        }

        var l = Sum(reactants);
        var r = Sum(products);
        return l.Keys.Union(r.Keys)
            .Select(el => new AtomBalance(el, l.GetValueOrDefault(el), r.GetValueOrDefault(el),
                l.GetValueOrDefault(el) == r.GetValueOrDefault(el)))
            .ToList();
    }

    /// <summary>
    /// Solves A·x = 0 (element rows × species columns, products negated) with exact rational
    /// Gauss-Jordan elimination and returns the smallest positive integer coefficients.
    /// </summary>
    public static (List<int>? Coefficients, string? Message) Balance(List<ParsedTerm> reactants, List<ParsedTerm> products)
    {
        var species = reactants.Concat(products).ToList();
        int n = species.Count;
        var elements = species.SelectMany(s => s.Atoms.Keys).Distinct().ToList();
        var rows = elements
            .Select(el => species.Select((s, j) => new Fraction(s.Atoms.GetValueOrDefault(el) * (j < reactants.Count ? 1 : -1))).ToArray())
            .ToList();
        if (species.Any(s => s.Charge != 0))
            rows.Add(species.Select((s, j) => new Fraction(s.Charge * (j < reactants.Count ? 1 : -1))).ToArray());

        var m = rows.ToArray();
        var pivotCols = new List<int>();
        var r = 0;
        for (var c = 0; c < n && r < m.Length; c++)
        {
            var p = Enumerable.Range(r, m.Length - r).FirstOrDefault(i => !m[i][c].IsZero, -1);
            if (p < 0) continue;
            (m[r], m[p]) = (m[p], m[r]);
            var pv = m[r][c];
            for (var j = 0; j < n; j++) m[r][j] /= pv;
            for (var i = 0; i < m.Length; i++)
            {
                if (i == r || m[i][c].IsZero) continue;
                var f = m[i][c];
                for (var j = 0; j < n; j++) m[i][j] -= f * m[r][j];
            }
            pivotCols.Add(c);
            r++;
        }

        var free = Enumerable.Range(0, n).Except(pivotCols).ToList();
        if (free.Count == 0)
            return (null, "مفيش طريقة توزن بيها المعادلة دي — راجع الصيغ");
        if (free.Count > 1)
            return (null, "المعادلة ليها أكتر من حل للوزن — جرب تفصلها لمعادلتين");

        var x = new Fraction[n];
        x[free[0]] = Fraction.One;
        for (var i = 0; i < pivotCols.Count; i++)
            x[pivotCols[i]] = -m[i][free[0]];

        if (x.Any(v => v.IsZero) || !(x.All(v => v.Sign > 0) || x.All(v => v.Sign < 0)))
            return (null, "المعادلة مينفعش تتوزن بمعاملات موجبة — فيه مادة زيادة أو ناقصة");

        var lcm = x.Aggregate(BigInteger.One, (acc, v) => acc / BigInteger.GreatestCommonDivisor(acc, v.Den) * v.Den);
        var ints = x.Select(v => BigInteger.Abs(v.Num * (lcm / v.Den))).ToList();
        var gcd = ints.Aggregate(BigInteger.Zero, BigInteger.GreatestCommonDivisor);
        return (ints.Select(v => (int)(v / gcd)).ToList(), null);
    }

    private static SpeciesResult ToResult(ParsedTerm t) =>
        new(t.Formula, t.Coefficient, t.Charge, t.State, t.Atoms, Math.Round(FormulaParser.MolarMass(t.Atoms), 3));

    private static string Display(ParsedTerm t, int coef)
    {
        var sb = new StringBuilder();
        if (coef != 1) sb.Append(coef);
        sb.Append(t.Formula);
        if (t.Charge != 0 && t.Formula is not ("e" or "e-"))
            sb.Append('^').Append(Math.Abs(t.Charge) == 1 ? "" : Math.Abs(t.Charge).ToString()).Append(t.Charge > 0 ? '+' : '-');
        if (t.State is not null) sb.Append('(').Append(t.State).Append(')');
        return sb.ToString();
    }

    [GeneratedRegex(@"\s*(<=>|<->|⇌|⟷|->|→|⟶|=)\s*")]
    private static partial Regex ArrowRegex();

    // A '+' separates species unless it belongs to a charge such as ^2+ or ^+
    [GeneratedRegex(@"(?<!\^\d*)\+")]
    private static partial Regex PlusRegex();
}

public readonly struct Fraction
{
    public BigInteger Num { get; }
    public BigInteger Den { get; }

    public static Fraction One => new(1);

    public Fraction(BigInteger num, BigInteger? den = null)
    {
        var d = den ?? BigInteger.One;
        if (d.IsZero) throw new DivideByZeroException();
        if (d.Sign < 0) { num = -num; d = -d; }
        var g = BigInteger.GreatestCommonDivisor(num, d);
        if (g.IsZero) g = BigInteger.One;
        Num = num / g;
        Den = d / g;
    }

    public bool IsZero => Num.IsZero;
    public int Sign => Num.Sign;

    public static Fraction operator -(Fraction a) => new(-a.Num, a.Den);
    public static Fraction operator -(Fraction a, Fraction b) => new(a.Num * b.Den - b.Num * a.Den, a.Den * b.Den);
    public static Fraction operator *(Fraction a, Fraction b) => new(a.Num * b.Num, a.Den * b.Den);
    public static Fraction operator /(Fraction a, Fraction b) => new(a.Num * b.Den, a.Den * b.Num);
}
