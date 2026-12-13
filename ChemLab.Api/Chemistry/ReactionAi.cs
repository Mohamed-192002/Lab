using System.Text.Json;
using System.Text.Json.Serialization;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Beta;
using Anthropic.Models.Beta.Messages;
using ChemLab.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace ChemLab.Api.Chemistry;

/// <summary>One reaction Claude proposes for what the user wrote, already balanced by our own solver.</summary>
public record ReactionSuggestion(
    string Name,
    string Equation,
    string Arrow,
    string? Above,
    string? Below,
    string Explanation,
    /// <summary>True when the user's reactants and products are exactly this reaction.</summary>
    bool Exact);

public record CompletionResult(List<ReactionSuggestion> Suggestions, string? Error, bool Cached);

/// <summary>
/// Asks an AI model what reaction(s) the user means: products, catalyst, heat, temperature, pressure.
/// The provider is set in appsettings ("Ai:Provider"): "Ollama" (free, runs locally) or "Anthropic" (Claude).
/// Nothing is hard-coded: any reaction works. Coefficients are NOT taken from the model; every
/// proposal is re-balanced by <see cref="EquationAnalyzer.Balance"/> and dropped if it can't be.
/// Results are cached in SQLite per set of species, so the same reaction is asked only once.
/// </summary>
public class ReactionAi(LabDbContext db, ILogger<ReactionAi> log, IConfiguration config, IHttpClientFactory http)
{
    private const string Model = "claude-opus-5-5";
    private const string PromptVersion = "v2";

    /// <summary>"Ollama" (default), "Gemini" or "Anthropic".</summary>
    private string Provider => (config["Ai:Provider"] ?? "Ollama").Trim().ToLowerInvariant();
    private bool UseOllama => Provider is not ("anthropic" or "gemini");
    private bool UseGemini => Provider == "gemini";
    private string OllamaModel => config["Ai:OllamaModel"] ?? "qwen2.5:7b";
    private string GeminiModel => config["Ai:GeminiModel"] ?? "gemini-3.5-flash";
    /// <summary>Gemini thinking level ("low", "medium", "high", or "off"): more thinking, more correct chemistry.</summary>
    private string GeminiThinking => config["Ai:GeminiThinking"] ?? "medium";
    /// <summary>Used when the main model's free quota is used up (it has its own quota). Empty = no fallback.</summary>
    private string GeminiFallbackModel => config["Ai:GeminiFallbackModel"] ?? "gemini-3.5-flash-lite";
    /// <summary>Set when this request was answered by the weaker fallback model: such answers are not cached.</summary>
    private bool _answeredByFallback;
    /// <summary>Part of the cache key, so answers from different models are kept apart.</summary>
    private string ModelTag => UseGemini ? $"gemini:{GeminiModel}" : UseOllama ? $"ollama:{OllamaModel}" : $"anthropic:{Model}";

    // One client for the whole app; it reads ANTHROPIC_API_KEY (or an `ant auth login` profile).
    private static readonly Lazy<AnthropicClient> Client = new(() => new AnthropicClient());

    private const string SystemPrompt = """
        You are the reaction engine of a chemistry-lab whiteboard used by Arabic-speaking (Egyptian) secondary-school
        and university students. Correctness matters more than anything: students learn from what you write.

        The user sends ONE of two things:
        1. "Equation: ..." — a chemical equation they are writing. It may be complete ("KClO3 -> KCl + O2"), have only
           the reactants ("KClO3" or "Cu + HNO3 ->"), or have some of the products.
        2. "Request: ..." — a reaction described in words, in Arabic or English, e.g. "تفاعل المية", "تحضير الأكسجين في المعمل",
           "صدأ الحديد", "Haber process", "تفاعلات الحديد". Return ALL the well-known reactions that match, the best-known one
           first: every reaction a student would find in textbooks under that name or topic, each variant (dilute/concentrated,
           heating/not, different products) as its own reaction. E.g. "تفاعل المية" = تكوين الماء من عنصريه, التحليل الكهربي
           للماء, تفاعل الصوديوم/البوتاسيوم/الكالسيوم مع الماء, تفاعل الحديد المسخن مع بخار الماء, ... Up to 15 reactions;
           do not pad the list with rare or doubtful ones. If the request is not about a chemical reaction, return an empty list.

        For each reaction give:
        - name: a short Arabic name of the reaction as taught in school (e.g. "تحضير الأكسجين من كلورات البوتاسيوم").
          Put concentration in the name when it matters (e.g. "تفاعل النحاس مع حمض النيتريك المركز").
        - reactants / products: chemical formulas only, plain ASCII, no coefficients, no states.
          Use parentheses for groups (Ca(OH)2, Fe2(SO4)3), "·" for hydrates, and ^ for ionic charges (Fe^3+, SO4^2-, e^-).
        - reversible: true only if the reaction is normally written with ⇌ (equilibrium, e.g. Haber, esterification), else false.
        - above: what is written above the arrow: a catalyst or a needed agent only, e.g. "MnO2", "Fe", "Pt", "V2O5",
          "H2SO4 مركز", "ضوء", "تحليل كهربي", "شرارة كهربية". Never put the words "مركز" or "مخفف" alone there.
        - below: heat and physical conditions only, e.g. "Δ", "450°C , 200 atm", "500°C".
          Use the symbol Δ for heating. Write words in Arabic and keep formulas/units in Latin characters.
          Use an empty string when nothing belongs there — never invent conditions a reaction does not need
          (e.g. Zn + HCl, neutralization and precipitation reactions need none).
        - explanation: one short Arabic sentence about what happens.

        Correctness rules (check each one before answering):
        - Every formula must be a real substance with correct valences (Fe2O3 not FeO3, Al2O3, CaCO3, NaHCO3, Fe3O4...).
        - Gaseous elements are diatomic: H2, O2, N2, F2, Cl2, Br2, I2 (never H, O, N, Cl alone as molecules).
          If the user wrote atoms (e.g. "H + O2"), use the correct molecules and say so in the explanation.
        - Products must be exactly what standard textbooks state for these reactants under the given conditions.
        - Combustion of hydrocarbons and alcohols in enough oxygen gives CO2 + H2O: put complete combustion first.
        - Metals with dilute HCl/H2SO4 give the salt + H2 only if the metal is above hydrogen in the activity series;
          Cu, Ag, Au do not react with dilute HCl. HNO3 with metals gives NO2 (concentrated) or NO (dilute), not H2.
        - Use the oxidation state the textbook uses (Fe + Cl2 → FeCl3, Fe + HCl → FeCl2, Fe + S → FeS).

        Rules for equations:
        - If the user already wrote both sides correctly, the first reaction MUST use exactly the user's species, only
          adding the conditions. If what they wrote is chemically wrong, give the correct reaction first and say in the
          explanation (Arabic) what was wrong.
        - If products are missing or partial, give the most common school reaction first. If the outcome depends on
          conditions (dilute vs concentrated, heating vs not), give each variant as a separate reaction.
        - For an "Equation:", at most 3 reactions in total. If the substances do not react at all, return an empty list.
        - Every reaction must be balanceable; you do not need to give coefficients.
        """;

    private static readonly Dictionary<string, JsonElement> Schema = new()
    {
        ["type"] = JsonSerializer.SerializeToElement("object"),
        ["additionalProperties"] = JsonSerializer.SerializeToElement(false),
        ["required"] = JsonSerializer.SerializeToElement(new[] { "reactions" }),
        ["properties"] = JsonSerializer.SerializeToElement(new
        {
            reactions = new
            {
                type = "array",
                items = new Dictionary<string, object>
                {
                    ["type"] = "object",
                    ["additionalProperties"] = false,
                    ["required"] = new[] { "name", "reactants", "products", "reversible", "above", "below", "explanation" },
                    ["properties"] = new Dictionary<string, object>
                    {
                        ["name"] = new { type = "string" },
                        ["reactants"] = new { type = "array", items = new { type = "string" } },
                        ["products"] = new { type = "array", items = new { type = "string" } },
                        ["reversible"] = new { type = "boolean" },
                        ["above"] = new { type = "string" },
                        ["below"] = new { type = "string" },
                        ["explanation"] = new { type = "string" },
                    },
                },
            },
        }),
    };

    public async Task<CompletionResult> CompleteAsync(string equation, CancellationToken ct)
    {
        List<ParsedTerm> reactants, products;
        try
        {
            (reactants, products, _) = EquationAnalyzer.ParsePartial(equation);
        }
        catch (ChemistryFormatException ex)
        {
            return new([], ex.Message, false);
        }

        var cacheKey = $"{PromptVersion}|{ModelTag}|{string.Join("+", reactants.Select(EquationAnalyzer.SpeciesKey).Order())}" +
                       $"=>{string.Join("+", products.Select(EquationAnalyzer.SpeciesKey).Order())}";

        var (raw, error, fromCache) = await AskCachedAsync(cacheKey, $"Equation: {equation}", ct);
        return error is not null ? new([], error, false) : new(ToSuggestions(raw, reactants, products), null, fromCache);
    }

    /// <summary>A reaction described in words ("تفاعل المية") → balanced equations with their conditions.</summary>
    public async Task<CompletionResult> DescribeAsync(string text, CancellationToken ct)
    {
        text = string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (text.Length == 0) return new([], "اكتب التفاعل اللي عايزه", false);
        if (text.Length > 300) return new([], "الطلب طويل أوي — اكتبه في جملة قصيرة", false);

        // "text3": the prompt for requests changed to return every matching reaction, so older short answers aren't reused.
        var cacheKey = $"{PromptVersion}|{ModelTag}|text3:{text.ToLowerInvariant()}";
        var (raw, error, fromCache) = await AskCachedAsync(cacheKey, $"Request: {text}", ct);
        if (error is not null) return new([], error, false);
        var list = ToSuggestions(raw, [], [], max: 15);
        return new(list, list.Count == 0 ? "مش لاقي تفاعل بالوصف ده — جرب تكتبه بشكل تاني" : null, fromCache);
    }

    /// <summary>Returns the model's reactions for <paramref name="userMessage"/>, from the cache when it was asked before.</summary>
    private async Task<(List<AiReaction> Raw, string? Error, bool Cached)> AskCachedAsync(string cacheKey, string userMessage, CancellationToken ct)
    {
        var cached = await db.ReactionCache.AsNoTracking().FirstOrDefaultAsync(c => c.Key == cacheKey, ct);
        List<AiReaction> raw;
        if (cached is not null)
        {
            return (JsonSerializer.Deserialize<List<AiReaction>>(cached.Json) ?? [], null, true);
        }
        else
        {
            try
            {
                raw = UseGemini ? await AskGeminiAsync(userMessage, ct)
                    : UseOllama ? await AskOllamaAsync(userMessage, ct)
                    : await AskClaudeAsync(userMessage, ct);
            }
            catch (ProviderException ex)
            {
                log.LogWarning(ex, "AI provider error");
                return ([], ex.Message, false);
            }
            catch (HttpRequestException ex) when (UseOllama)
            {
                log.LogWarning(ex, "Ollama request failed");
                return ([], ex.StatusCode == System.Net.HttpStatusCode.NotFound
                    ? $"الموديل {OllamaModel} مش متنزل — اكتب في الترمينال: ollama pull {OllamaModel}"
                    : "Ollama مش شغال — شغّل برنامج Ollama (أو نزّله من ollama.com)", false);
            }
            catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
            {
                log.LogWarning(ex, "AI request timed out");
                return ([], UseOllama
                    ? "Ollama أخد وقت طويل ومردش — جرب تاني أو استخدم موديل أصغر"
                    : "الـ AI أخد وقت طويل ومردش — جرب تاني", false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "Claude request failed");
                var noCredentials = ex is AnthropicUnauthorizedException ||
                                    ex.Message.Contains("api key", StringComparison.OrdinalIgnoreCase) ||
                                    ex.Message.Contains("apikey", StringComparison.OrdinalIgnoreCase) ||
                                    ex.Message.Contains("credential", StringComparison.OrdinalIgnoreCase);
                var noCredit = ex.Message.Contains("credit balance", StringComparison.OrdinalIgnoreCase);
                return ([], noCredentials
                    ? "الـ AI مش متوصل — لازم تحط ANTHROPIC_API_KEY وتشغّل الـ API تاني"
                    : noCredit
                        ? "رصيد حساب Anthropic خلص — اشحن رصيد من Plans & Billing في platform.claude.com"
                        : "الـ AI مردش دلوقتي — جرب تاني كمان شوية", false);
            }
            // Answers from the fallback model are not kept, so the stronger model is asked again next time.
            if (!_answeredByFallback)
            {
                var entry = new ReactionCacheEntry { Key = cacheKey, Json = JsonSerializer.Serialize(raw) };
                db.ReactionCache.Add(entry);
                try
                {
                    await db.SaveChangesAsync(ct);
                }
                catch (DbUpdateException)
                {
                    // Another request for the same reaction saved it first: that's fine.
                    db.Entry(entry).State = EntityState.Detached;
                }
            }
        }
        return (raw, null, false);
    }

    private static async Task<List<AiReaction>> AskClaudeAsync(string userMessage, CancellationToken ct)
    {
        var response = await Client.Value.Beta.Messages.Create(new MessageCreateParams
        {
            Model = Model,
            MaxTokens = 16000,
            // If a safety classifier ever declines, the API re-runs the request on a fallback model.
            Betas = [AnthropicBeta.ServerSideFallback2026_07_01],
            Fallbacks = new Default(),
            OutputConfig = new BetaOutputConfig
            {
                Effort = Effort.Medium,
                Format = new BetaJsonOutputFormat { Schema = Schema },
            },
            System = SystemPrompt,
            Messages = [new BetaUserMessageParam { Content = userMessage }],
        }, ct);

        if (response.StopReason == "refusal")
            return [];

        var json = string.Concat(response.Content.Select(b => b.TryPickText(out var t) ? t.Text : ""));
        return JsonSerializer.Deserialize<AiAnswer>(json)?.Reactions ?? [];
    }

    /// <summary>Google Gemini (free tier with an AI Studio key) through its REST API, with a response schema.</summary>
    private async Task<List<AiReaction>> AskGeminiAsync(string userMessage, CancellationToken ct)
    {
        // A terminal opened before the key was saved doesn't have it in its environment,
        // so on Windows also read it from the user's saved environment variables.
        var key = config["Ai:GeminiApiKey"]
                  ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY")
                  ?? (OperatingSystem.IsWindows()
                      ? Environment.GetEnvironmentVariable("GEMINI_API_KEY", EnvironmentVariableTarget.User)
                      : null);
        if (string.IsNullOrWhiteSpace(key))
            throw new ProviderException("Gemini مش متوصل — لازم تحط GEMINI_API_KEY وتشغّل الـ API تاني");

        var client = http.CreateClient("gemini");
        var payload = new
        {
            systemInstruction = new { parts = new[] { new { text = SystemPrompt } } },
            contents = new[] { new { role = "user", parts = new[] { new { text = userMessage } } } },
            generationConfig = GeminiThinking.Equals("off", StringComparison.OrdinalIgnoreCase)
                ? (object)new { temperature = 0, responseMimeType = "application/json", responseSchema = GeminiSchema }
                : new
                {
                    temperature = 0,
                    responseMimeType = "application/json",
                    responseSchema = GeminiSchema,
                    thinkingConfig = new { thinkingLevel = GeminiThinking },
                },
        };

        var (res, body) = await SendGeminiAsync(client, key, GeminiModel, payload, ct);
        if (res.StatusCode == System.Net.HttpStatusCode.TooManyRequests &&
            !string.IsNullOrWhiteSpace(GeminiFallbackModel) && GeminiFallbackModel != GeminiModel)
        {
            log.LogInformation("Gemini {Model} quota used up, using {Fallback}", GeminiModel, GeminiFallbackModel);
            res.Dispose();
            // Ask the lite model without a thinking level (it may not support the same levels).
            var litePayload = new
            {
                payload.systemInstruction,
                payload.contents,
                generationConfig = new { temperature = 0, responseMimeType = "application/json", responseSchema = GeminiSchema },
            };
            (res, body) = await SendGeminiAsync(client, key, GeminiFallbackModel, litePayload, ct);
            _answeredByFallback = res.IsSuccessStatusCode;
        }
        using var _ = res;
        if (!res.IsSuccessStatusCode)
        {
            log.LogWarning("Gemini {Status}: {Body}", (int)res.StatusCode, body);
            throw new ProviderException((int)res.StatusCode switch
            {
                400 when body.Contains("API_KEY", StringComparison.OrdinalIgnoreCase) => "مفتاح Gemini غلط — اتأكد من GEMINI_API_KEY",
                401 or 403 => "مفتاح Gemini مرفوض — اتأكد من GEMINI_API_KEY",
                404 => $"الموديل {GeminiModel} مش موجود في Gemini — غيّر Ai:GeminiModel في appsettings.json",
                429 => "خلصت حدود Gemini المجانية دلوقتي — استنى شوية وجرب تاني",
                503 => "Gemini عليه ضغط دلوقتي — جرب تاني كمان شوية",
                _ => "Gemini مردش دلوقتي — جرب تاني كمان شوية",
            });
        }

        using var doc = JsonDocument.Parse(body);
        if (!doc.RootElement.TryGetProperty("candidates", out var cands) || cands.GetArrayLength() == 0)
            return []; // blocked or empty answer
        var parts = cands[0].GetProperty("content").GetProperty("parts");
        var json = string.Concat(parts.EnumerateArray()
            .Where(p => !(p.TryGetProperty("thought", out var th) && th.ValueKind == JsonValueKind.True))
            .Select(p => p.TryGetProperty("text", out var t) ? t.GetString() : ""));
        try
        {
            return JsonSerializer.Deserialize<AiAnswer>(json)?.Reactions ?? [];
        }
        catch (JsonException ex)
        {
            log.LogWarning(ex, "Gemini returned invalid JSON: {Json}", json);
            return [];
        }
    }

    /// <summary>One Gemini call. The free tier is often briefly overloaded (503): retry a couple of times.</summary>
    private static async Task<(HttpResponseMessage Res, string Body)> SendGeminiAsync(
        HttpClient client, string key, string model, object payload, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"v1beta/models/{model}:generateContent");
            req.Headers.Add("x-goog-api-key", key);
            req.Content = JsonContent.Create(payload);
            var res = await client.SendAsync(req, ct);
            var body = await res.Content.ReadAsStringAsync(ct);
            if (res.StatusCode != System.Net.HttpStatusCode.ServiceUnavailable || attempt == 3)
                return (res, body);
            res.Dispose();
            await Task.Delay(TimeSpan.FromSeconds(2 * attempt), ct);
        }
    }

    /// <summary>Gemini's responseSchema is an OpenAPI subset: same shape as <see cref="Schema"/>, without additionalProperties.</summary>
    private static readonly object GeminiSchema = new
    {
        type = "object",
        required = new[] { "reactions" },
        properties = new
        {
            reactions = new
            {
                type = "array",
                items = new
                {
                    type = "object",
                    required = new[] { "name", "reactants", "products", "reversible", "above", "below", "explanation" },
                    properties = new
                    {
                        name = new { type = "string" },
                        reactants = new { type = "array", items = new { type = "string" } },
                        products = new { type = "array", items = new { type = "string" } },
                        reversible = new { type = "boolean" },
                        above = new { type = "string" },
                        below = new { type = "string" },
                        explanation = new { type = "string" },
                    },
                },
            },
        },
    };

    /// <summary>A provider failure whose message is already written for the user.</summary>
    private class ProviderException(string message) : Exception(message);

    /// <summary>Local model through Ollama's chat API, with the same JSON schema as structured output.</summary>
    private async Task<List<AiReaction>> AskOllamaAsync(string userMessage, CancellationToken ct)
    {
        var client = http.CreateClient("ollama");
        var body = new
        {
            model = OllamaModel,
            stream = false,
            format = Schema,
            options = new { temperature = 0 },
            messages = new object[]
            {
                new { role = "system", content = SystemPrompt },
                new { role = "user", content = userMessage },
            },
        };
        using var res = await client.PostAsJsonAsync("/api/chat", body, ct);
        res.EnsureSuccessStatusCode();
        using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var json = doc.RootElement.GetProperty("message").GetProperty("content").GetString() ?? "{}";
        try
        {
            return JsonSerializer.Deserialize<AiAnswer>(json)?.Reactions ?? [];
        }
        catch (JsonException ex)
        {
            log.LogWarning(ex, "Ollama returned invalid JSON: {Json}", json);
            return [];
        }
    }

    /// <summary>Re-balances every proposal with our exact solver and marks the one that matches the user's line.</summary>
    private static List<ReactionSuggestion> ToSuggestions(List<AiReaction> raw, List<ParsedTerm> reactants, List<ParsedTerm> products, int max = 3)
    {
        var userR = reactants.Select(EquationAnalyzer.SpeciesKey).ToHashSet();
        var userP = products.Select(EquationAnalyzer.SpeciesKey).ToHashSet();
        var list = new List<ReactionSuggestion>();

        foreach (var r in raw.Take(max))
        {
            try
            {
                var re = r.Reactants.Select(FormulaParser.ParseTerm).ToList();
                var pr = r.Products.Select(FormulaParser.ParseTerm).ToList();
                if (re.Count == 0 || pr.Count == 0) continue;
                var (coefs, _) = EquationAnalyzer.Balance(re, pr);
                if (coefs is null) continue; // the model proposed something that can't be balanced: drop it

                var arrow = r.Reversible ? "⇌" : "→";
                var exact = userP.Count > 0 &&
                            re.Select(EquationAnalyzer.SpeciesKey).ToHashSet().SetEquals(userR) &&
                            pr.Select(EquationAnalyzer.SpeciesKey).ToHashSet().SetEquals(userP);
                var equation = EquationAnalyzer.FormatEquation(re, pr, coefs, arrow);
                if (list.Any(s => s.Equation == equation)) continue; // same reaction twice: keep the first
                list.Add(new ReactionSuggestion(
                    r.Name, equation, arrow,
                    NullIfEmpty(r.Above), NullIfEmpty(r.Below), r.Explanation, exact));
            }
            catch (ChemistryFormatException)
            {
                // formula the parser doesn't understand: skip this proposal
            }
        }
        return list.OrderByDescending(s => s.Exact).ToList();
    }

    private static string? NullIfEmpty(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    private record AiAnswer([property: JsonPropertyName("reactions")] List<AiReaction> Reactions);

    private record AiReaction(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("reactants")] List<string> Reactants,
        [property: JsonPropertyName("products")] List<string> Products,
        [property: JsonPropertyName("reversible")] bool Reversible,
        [property: JsonPropertyName("above")] string Above,
        [property: JsonPropertyName("below")] string Below,
        [property: JsonPropertyName("explanation")] string Explanation);
}
