using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;

namespace AetherPlay.Infrastructure.Logging;

public sealed class RollingFileLoggerProvider : ILoggerProvider
{
    private readonly string _logDirectory;
    private readonly LogLevel _minimumLevel;
    private readonly ConcurrentDictionary<string, RollingFileLogger> _loggers = new(StringComparer.Ordinal);
    private readonly object _writeLock = new();
    private string _currentDateStamp = string.Empty;
    private StreamWriter? _writer;
    private bool _disposed;

    public RollingFileLoggerProvider(string logDirectory, LogLevel minimumLevel = LogLevel.Information)
    {
        _logDirectory = logDirectory;
        _minimumLevel = minimumLevel;
        Directory.CreateDirectory(_logDirectory);
    }

    public ILogger CreateLogger(string categoryName) =>
        _loggers.GetOrAdd(categoryName, name => new RollingFileLogger(name, this));

    internal bool IsEnabled(LogLevel level) => !_disposed && level >= _minimumLevel;

    internal void WriteEntry(LogLevel level, string category, EventId eventId, string message, Exception? exception)
    {
        if (_disposed) return;

        var now = DateTimeOffset.Now;
        var dateStamp = now.ToString("yyyy-MM-dd");
        var line = $"[{now:yyyy-MM-dd HH:mm:ss.fff zzz}] [{level,-11}] [{category}] {message}";
        if (exception is not null)
        {
            line += Environment.NewLine + exception;
        }

        lock (_writeLock)
        {
            if (_disposed) return;
            EnsureWriter(dateStamp);
            _writer?.WriteLine(line);
            _writer?.Flush();
        }
    }

    private void EnsureWriter(string dateStamp)
    {
        if (_writer is not null && _currentDateStamp == dateStamp) return;

        _writer?.Dispose();
        _currentDateStamp = dateStamp;
        var path = Path.Combine(_logDirectory, $"aetherplay-{dateStamp}.log");
        var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
        _writer = new StreamWriter(stream) { AutoFlush = false };
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        lock (_writeLock)
        {
            _writer?.Dispose();
            _writer = null;
        }
    }

    private sealed class RollingFileLogger(string categoryName, RollingFileLoggerProvider provider) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => provider.IsEnabled(logLevel);

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel)) return;
            var msg = formatter(state, exception);
            provider.WriteEntry(logLevel, categoryName, eventId, msg, exception);
        }
    }
}
