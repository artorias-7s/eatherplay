namespace AetherPlay.Infrastructure.Configuration;

public sealed class AetherPlayOptions
{
    public const string SectionName = "AetherPlay";

    public string DataDirectory { get; set; } = string.Empty;
    public string DatabaseFileName { get; set; } = "aetherplay.db";
    public string VaultFileName { get; set; } = "secrets.vault.json";
    public string LogDirectory { get; set; } = string.Empty;
    public string SupabaseUrl { get; set; } = string.Empty;
    public string SupabaseAnonKey { get; set; } = string.Empty;

    public string ResolveDataDirectory()
    {
        if (!string.IsNullOrWhiteSpace(DataDirectory))
        {
            return Path.GetFullPath(DataDirectory);
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(localAppData, "AetherPlay");
    }

    public string ResolveDatabasePath() => Path.Combine(ResolveDataDirectory(), DatabaseFileName);

    public string ResolveVaultPath() => Path.Combine(ResolveDataDirectory(), VaultFileName);

    public string ResolveLogDirectory()
    {
        if (!string.IsNullOrWhiteSpace(LogDirectory))
        {
            return Path.GetFullPath(LogDirectory);
        }

        return Path.Combine(ResolveDataDirectory(), "logs");
    }
}
