using System.Text.RegularExpressions;

namespace AetherPlay.Core.Moderation;

public enum SafetySeverity
{
    Clean,
    Profanity,
    NsfwIllegal,
    CsamZeroTolerance,
}

public sealed record SafetyCheckResult(
    bool Allowed,
    SafetySeverity Severity,
    string SanitizedText,
    string? Reason = null);

public sealed record EmailValidationResult(
    bool Valid,
    string Normalized,
    string? Reason = null);

public static partial class SafetyModerationEngine
{
    private static readonly Regex[] CsamAndGroomingPatterns =
    [
        new(@"\b(csam|cp\s*links|loli|shota|pedo|pedophile|paedophile)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(underage|minor|child|kid|preteen|tween)\s*(nude|nudes|porn|sex|nsfw|erotic|exploit|pics)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(nude|nudes|porn|sex|sexual|erotic)\s*(of|with|for)?\s*(a\s*)?(minor|child|kid|underage|preteen)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(groom|grooming)\s*(a\s*)?(kid|child|minor|teen)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(send|trade|sell|buy)\s*(me\s*)?(your\s*)?(nudes|pics)\b.*\b(under\s*1[0-7]|kid|minor|teen)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
    ];

    private static readonly Regex[] NsfwIllegalPatterns =
    [
        new(@"\b(pornhub|xvideos|onlyfans|xnxx|redtube|hentaihaven)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(kill\s*yourself|kys|how\s*to\s*suicide|self\s*harm)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(buy|sell)\s*(meth|cocaine|heroin|fentanyl|illegal\s*guns|ghost\s*gun)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"(discord\s*nitro\s*free\s*https?:|steam\s*free\s*gift\s*https?:)", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\b(grabify|iplogger)\.[a-z]{2,}", RegexOptions.IgnoreCase | RegexOptions.Compiled),
    ];

    private static readonly Regex[] ProfanityPatterns =
    [
        new(@"\bf[\W_]*u[\W_]*c[\W_]*k(?:ing|er|ed|s)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bs[\W_]*h[\W_]*[i1!][\W_]*t(?:ty|s|ting)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bb[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h(?:es|ing)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\ba[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e(?:s)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bc[\W_]*u[\W_]*n[\W_]*t(?:s)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bd[\W_]*[i1!][\W_]*c[\W_]*k(?:head)?\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bs[\W_]*l[\W_]*u[\W_]*t\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"\bw[\W_]*h[\W_]*o[\W_]*r[\W_]*e\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
    ];

    private static readonly HashSet<string> BlockedDisposableDomains = new(StringComparer.OrdinalIgnoreCase)
    {
        "example.com", "example.org", "example.net", "test.com", "test.org", "test.net",
        "fake.com", "fakeemail.com", "fakeinbox.com", "invalid.com", "localhost", "localhost.com",
        "mailinator.com", "guerrillamail.com", "guerrillamail.org", "guerrillamailblock.com",
        "sharklasers.com", "grr.la", "tempmail.com", "temp-mail.org", "temp-mail.io",
        "10minutemail.com", "10minutemail.net", "yopmail.com", "yopmail.fr", "throwawaymail.com",
        "trashmail.com", "trashmail.net", "getnada.com", "nada.email", "dispostable.com",
        "mintemail.com", "mytemp.email", "mohmal.com", "maildrop.cc", "emailondeck.com",
        "burnermail.io", "nomail.com", "noemail.com", "none.com", "na.com", "dummy.com",
        "asdf.com", "qwer.com", "a.com",
    };

    [GeneratedRegex(@"[^\w\s:/.]")]
    private static partial Regex NonWordNoiseRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiSpaceRegex();

    [GeneratedRegex(@"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$")]
    private static partial Regex EmailLocalRegex();

    [GeneratedRegex(@"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$")]
    private static partial Regex EmailDomainRegex();

    public static string NormalizeLeetspeak(string input)
    {
        var lower = (input ?? string.Empty).ToLowerInvariant()
            .Replace('0', 'o')
            .Replace('1', 'i')
            .Replace('!', 'i')
            .Replace('|', 'i')
            .Replace('3', 'e')
            .Replace('4', 'a')
            .Replace('@', 'a')
            .Replace('5', 's')
            .Replace('$', 's')
            .Replace('7', 't');

        lower = NonWordNoiseRegex().Replace(lower, " ");
        return MultiSpaceRegex().Replace(lower, " ").Trim();
    }

    public static SafetyCheckResult EvaluateTextSafety(string? rawText)
    {
        var input = rawText ?? string.Empty;
        var normalized = NormalizeLeetspeak(input);

        foreach (var rx in CsamAndGroomingPatterns)
        {
            if (rx.IsMatch(input) || rx.IsMatch(normalized))
            {
                return new SafetyCheckResult(
                    false,
                    SafetySeverity.CsamZeroTolerance,
                    string.Empty,
                    "Blocked by zero-tolerance child safety protection. This incident has been logged.");
            }
        }

        foreach (var rx in NsfwIllegalPatterns)
        {
            if (rx.IsMatch(input) || rx.IsMatch(normalized))
            {
                return new SafetyCheckResult(
                    false,
                    SafetySeverity.NsfwIllegal,
                    string.Empty,
                    "Blocked by community safety rules: sexually explicit, self-harm, illegal, or phishing links are prohibited.");
            }
        }

        var sanitized = input;
        var masked = false;
        foreach (var rx in ProfanityPatterns)
        {
            if (rx.IsMatch(sanitized))
            {
                masked = true;
                sanitized = rx.Replace(sanitized, "****");
            }
        }

        return new SafetyCheckResult(
            true,
            masked ? SafetySeverity.Profanity : SafetySeverity.Clean,
            sanitized);
    }

    public static bool IsAllowedSafeGifUrl(string? url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme != Uri.UriSchemeHttps) return false;
        var host = uri.Host.ToLowerInvariant();
        return host == "giphy.com" || host.EndsWith(".giphy.com", StringComparison.Ordinal) ||
               host == "tenor.com" || host.EndsWith(".tenor.com", StringComparison.Ordinal);
    }

    public static EmailValidationResult ValidateRealEmail(string? rawEmail)
    {
        var normalized = (rawEmail ?? string.Empty).Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(normalized))
        {
            return new EmailValidationResult(false, normalized, "Please enter your email address.");
        }

        if (normalized.Length > 254 || normalized.Any(char.IsWhiteSpace) || normalized.Contains(".."))
        {
            return new EmailValidationResult(false, normalized, "Please enter a valid email address without spaces.");
        }

        var atIndex = normalized.IndexOf('@');
        if (atIndex <= 0 || atIndex != normalized.LastIndexOf('@'))
        {
            return new EmailValidationResult(false, normalized, "Please enter a valid email address (for example, name@gmail.com).");
        }

        var local = normalized[..atIndex];
        var domain = normalized[(atIndex + 1)..];

        if (local.Length > 64 || local.StartsWith('.') || local.EndsWith('.') || !EmailLocalRegex().IsMatch(local))
        {
            return new EmailValidationResult(false, normalized, "Please enter a valid email address.");
        }

        if (!EmailDomainRegex().IsMatch(domain))
        {
            return new EmailValidationResult(false, normalized, "Enter an email address with a valid domain (e.g. gmail.com, outlook.com).");
        }

        if (domain.EndsWith(".test") || domain.EndsWith(".invalid") || domain.EndsWith(".local") ||
            domain.EndsWith(".localhost") || domain.EndsWith(".example") ||
            BlockedDisposableDomains.Contains(domain) ||
            BlockedDisposableDomains.Any(b => domain.EndsWith($".{b}", StringComparison.OrdinalIgnoreCase)))
        {
            return new EmailValidationResult(false, normalized, "Please use a permanent personal email address (Gmail, Outlook, Yahoo, iCloud, etc.).");
        }

        return new EmailValidationResult(true, normalized);
    }
}
