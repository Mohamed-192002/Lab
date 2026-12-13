using System.Text.Json;
using ChemLab.Api.Chemistry;
using ChemLab.Api.Data;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// SQLite file in App_Data next to the app (not under wwwroot, so it is never served to the browser).
// On a server it can be moved with the ConnectionStrings__Lab environment variable.
var dataDir = Path.Combine(builder.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(dataDir);
builder.Services.AddDbContext<LabDbContext>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Lab") ?? $"Data Source={Path.Combine(dataDir, "chemlab.db")}"));

builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? ["http://localhost:4200"])
    .AllowAnyHeader()
    .AllowAnyMethod()));

builder.Services.AddScoped<ReactionAi>();
// Local models on CPU can be slow: give them a few minutes.
builder.Services.AddHttpClient("ollama", c =>
{
    c.BaseAddress = new Uri(builder.Configuration["Ai:OllamaUrl"] ?? "http://localhost:11434");
    c.Timeout = TimeSpan.FromMinutes(5);
});
builder.Services.AddHttpClient("gemini", c =>
{
    c.BaseAddress = new Uri("https://generativelanguage.googleapis.com/");
    c.Timeout = TimeSpan.FromMinutes(2);
});

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<LabDbContext>();
    db.Database.EnsureCreated();
    db.EnsureReactionCacheTable();
    if (!db.Boards.Any())
    {
        db.Boards.Add(new Board
        {
            Title = "أمثلة جاهزة",
            LinesJson = SampleBoard.LinesJson
        });
        db.SaveChanges();
    }
}

app.UseCors();

// The built Angular app is published into wwwroot, so one site serves both the pages and the API.
app.UseDefaultFiles();
app.UseStaticFiles();

var api = app.MapGroup("/api");

// ---------- Periodic table ----------
api.MapGet("/elements", () => PeriodicTable.All);

// ---------- Chemistry tools ----------
api.MapPost("/chemistry/analyze", (AnalyzeRequest req) => EquationAnalyzer.Analyze(req.Equation));

// Any reaction, no fixed list: Claude proposes products + conditions, our solver balances them.
api.MapPost("/chemistry/complete", (AnalyzeRequest req, ReactionAi ai, CancellationToken ct) => ai.CompleteAsync(req.Equation, ct));
// A reaction described in words, e.g. "تفاعل المية" → the equation(s) with conditions.
api.MapPost("/chemistry/describe", (DescribeRequest req, ReactionAi ai, CancellationToken ct) => ai.DescribeAsync(req.Text, ct));

api.MapGet("/chemistry/molar-mass", (string formula) =>
{
    try
    {
        var atoms = FormulaParser.ParseFormula(FormulaParser.Normalize(formula));
        return Results.Ok(new { formula, atoms, molarMass = Math.Round(FormulaParser.MolarMass(atoms), 3) });
    }
    catch (ChemistryFormatException ex)
    {
        return Results.BadRequest(new { error = ex.Message });
    }
});

// ---------- Boards (saved equations) ----------
var boards = api.MapGroup("/boards");

boards.MapGet("/", async (LabDbContext db) =>
    (await db.Boards.OrderByDescending(b => b.UpdatedAt).ToListAsync()).Select(BoardDto.From));

boards.MapGet("/{id:int}", async (int id, LabDbContext db) =>
    await db.Boards.FindAsync(id) is { } b ? Results.Ok(BoardDto.From(b)) : Results.NotFound());

boards.MapPost("/", async (SaveBoardRequest req, LabDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest(new { error = "اكتب اسم للسبورة" });
    var board = new Board { Title = req.Title.Trim(), LinesJson = req.Lines.GetRawText() };
    db.Boards.Add(board);
    await db.SaveChangesAsync();
    return Results.Created($"/api/boards/{board.Id}", BoardDto.From(board));
});

boards.MapPut("/{id:int}", async (int id, SaveBoardRequest req, LabDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest(new { error = "اكتب اسم للسبورة" });
    var board = await db.Boards.FindAsync(id);
    if (board is null) return Results.NotFound();
    board.Title = req.Title.Trim();
    board.LinesJson = req.Lines.GetRawText();
    board.UpdatedAt = DateTime.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(BoardDto.From(board));
});

boards.MapDelete("/{id:int}", async (int id, LabDbContext db) =>
{
    var deleted = await db.Boards.Where(b => b.Id == id).ExecuteDeleteAsync();
    return deleted > 0 ? Results.NoContent() : Results.NotFound();
});

// Angular routes (anything that isn't an API call or a file) load the app.
app.MapFallbackToFile("index.html");

app.Run();

record AnalyzeRequest(string Equation);
record DescribeRequest(string Text);

record SaveBoardRequest(string Title, JsonElement Lines);

record BoardDto(int Id, string Title, JsonElement Lines, DateTime CreatedAt, DateTime UpdatedAt)
{
    public static BoardDto From(Board b) =>
        new(b.Id, b.Title, JsonDocument.Parse(b.LinesJson).RootElement.Clone(),
            DateTime.SpecifyKind(b.CreatedAt, DateTimeKind.Utc), DateTime.SpecifyKind(b.UpdatedAt, DateTimeKind.Utc));
}

static class SampleBoard
{
    // Token lines in the same shape the Angular board uses: { "t": type, "v": value }
    public const string LinesJson = """
    [
      [{"t":"num","v":"2"},{"t":"el","v":"H"},{"t":"num","v":"2"},{"t":"op","v":"+"},{"t":"el","v":"O"},{"t":"num","v":"2"},{"t":"arrow","v":"→"},{"t":"num","v":"2"},{"t":"el","v":"H"},{"t":"num","v":"2"},{"t":"el","v":"O"}],
      [{"t":"el","v":"C"},{"t":"el","v":"H"},{"t":"num","v":"4"},{"t":"op","v":"+"},{"t":"el","v":"O"},{"t":"num","v":"2"},{"t":"arrow","v":"→"},{"t":"el","v":"C"},{"t":"el","v":"O"},{"t":"num","v":"2"},{"t":"op","v":"+"},{"t":"el","v":"H"},{"t":"num","v":"2"},{"t":"el","v":"O"}],
      [{"t":"el","v":"N"},{"t":"num","v":"2"},{"t":"state","v":"(g)"},{"t":"op","v":"+"},{"t":"num","v":"3"},{"t":"el","v":"H"},{"t":"num","v":"2"},{"t":"state","v":"(g)"},{"t":"arrow","v":"⇌"},{"t":"num","v":"2"},{"t":"el","v":"N"},{"t":"el","v":"H"},{"t":"num","v":"3"},{"t":"state","v":"(g)"}]
    ]
    """;
}
