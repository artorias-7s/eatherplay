using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Security;

/// <summary>
/// Encrypts secrets at rest using Windows DPAPI (ProtectedDataScope.CurrentUser)
/// with atomic temp-file replacement in LocalApplicationData.
/// </summary>
public sealed class DpapiSecureStorageService : ISecureStorageService
{
    private static readonly byte[] AdditionalEntropy = "AetherPlay.Vault.v1"u8.ToArray();

    private readonly string _vaultPath;
    private readonly ILogger<DpapiSecureStorageService> _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);

    public DpapiSecureStorageService(string vaultPath, ILogger<DpapiSecureStorageService> logger)
    {
        _vaultPath = Path.GetFullPath(vaultPath);
        _logger = logger;
        var dir = Path.GetDirectoryName(_vaultPath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }
    }

    public async Task SetSecretAsync(string key, string value, CancellationToken cancellationToken = default)
    {
        EnsureWindowsSupported();
        ArgumentException.ThrowIfNullOrWhiteSpace(key);

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var vault = await ReadVaultLockedAsync(cancellationToken).ConfigureAwait(false);
            var plainBytes = Encoding.UTF8.GetBytes(value ?? string.Empty);
            var cipherBytes = ProtectBytes(plainBytes);
            vault[key] = Convert.ToBase64String(cipherBytes);
            await WriteVaultAtomicLockedAsync(vault, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<string?> GetSecretAsync(string key, CancellationToken cancellationToken = default)
    {
        EnsureWindowsSupported();
        if (string.IsNullOrWhiteSpace(key)) return null;

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var vault = await ReadVaultLockedAsync(cancellationToken).ConfigureAwait(false);
            if (!vault.TryGetValue(key, out var b64) || string.IsNullOrEmpty(b64))
            {
                return null;
            }

            try
            {
                var cipherBytes = Convert.FromBase64String(b64);
                var plainBytes = UnprotectBytes(cipherBytes);
                return Encoding.UTF8.GetString(plainBytes);
            }
            catch (CryptographicException ex)
            {
                _logger.LogWarning(ex, "Unable to decrypt secret '{SecretKey}' under current Windows user.", key);
                return null;
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<bool> HasSecretAsync(string key, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(key)) return false;
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var vault = await ReadVaultLockedAsync(cancellationToken).ConfigureAwait(false);
            return vault.TryGetValue(key, out var val) && !string.IsNullOrEmpty(val);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task DeleteSecretAsync(string key, CancellationToken cancellationToken = default)
    {
        EnsureWindowsSupported();
        if (string.IsNullOrWhiteSpace(key)) return;

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var vault = await ReadVaultLockedAsync(cancellationToken).ConfigureAwait(false);
            if (vault.Remove(key))
            {
                await WriteVaultAtomicLockedAsync(vault, cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<Dictionary<string, string>> ReadVaultLockedAsync(CancellationToken cancellationToken)
    {
        if (!File.Exists(_vaultPath))
        {
            return new Dictionary<string, string>(StringComparer.Ordinal);
        }

        try
        {
            var json = await File.ReadAllTextAsync(_vaultPath, cancellationToken).ConfigureAwait(false);
            return JsonSerializer.Deserialize<Dictionary<string, string>>(json)
                ?? new Dictionary<string, string>(StringComparer.Ordinal);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed reading encrypted vault file {VaultPath}; starting clean map.", _vaultPath);
            return new Dictionary<string, string>(StringComparer.Ordinal);
        }
    }

    private async Task WriteVaultAtomicLockedAsync(Dictionary<string, string> vault, CancellationToken cancellationToken)
    {
        var tmpPath = $"{_vaultPath}.tmp.{Guid.NewGuid():N}";
        var json = JsonSerializer.Serialize(vault, new JsonSerializerOptions { WriteIndented = true });
        await File.WriteAllTextAsync(tmpPath, json, cancellationToken).ConfigureAwait(false);
        File.Move(tmpPath, _vaultPath, overwrite: true);
    }

    private static void EnsureWindowsSupported()
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new PlatformNotSupportedException("Windows DPAPI secure storage is only supported on Windows.");
        }
    }

    [SupportedOSPlatform("windows")]
    private static byte[] ProtectBytes(byte[] plainBytes) =>
        ProtectedData.Protect(plainBytes, AdditionalEntropy, DataProtectionScope.CurrentUser);

    [SupportedOSPlatform("windows")]
    private static byte[] UnprotectBytes(byte[] cipherBytes) =>
        ProtectedData.Unprotect(cipherBytes, AdditionalEntropy, DataProtectionScope.CurrentUser);
}
