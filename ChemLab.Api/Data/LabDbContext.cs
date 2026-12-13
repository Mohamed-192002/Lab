using Microsoft.EntityFrameworkCore;

namespace ChemLab.Api.Data;

/// <summary>A saved board. <see cref="LinesJson"/> holds the token lines exactly as the Angular board sends them.</summary>
public class Board
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public string LinesJson { get; set; } = "[]";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Claude's answer for one set of species, so each reaction is asked about only once.</summary>
public class ReactionCacheEntry
{
    public int Id { get; set; }
    public string Key { get; set; } = "";
    public string Json { get; set; } = "[]";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class LabDbContext(DbContextOptions<LabDbContext> options) : DbContext(options)
{
    public DbSet<Board> Boards => Set<Board>();
    public DbSet<ReactionCacheEntry> ReactionCache => Set<ReactionCacheEntry>();

    /// <summary>EnsureCreated doesn't add tables to an existing database, so create the cache table if missing.</summary>
    public void EnsureReactionCacheTable() => Database.ExecuteSqlRaw("""
        CREATE TABLE IF NOT EXISTS "ReactionCache" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_ReactionCache" PRIMARY KEY AUTOINCREMENT,
            "Key" TEXT NOT NULL,
            "Json" TEXT NOT NULL,
            "CreatedAt" TEXT NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS "IX_ReactionCache_Key" ON "ReactionCache" ("Key");
        """);

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Board>(e =>
        {
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.LinesJson).IsRequired();
        });
        b.Entity<ReactionCacheEntry>(e =>
        {
            e.ToTable("ReactionCache");
            e.HasIndex(x => x.Key).IsUnique();
        });
    }
}
