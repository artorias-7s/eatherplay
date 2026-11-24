using System.Collections.Concurrent;
using AetherPlay.Core.Models;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;
using NAudio.CoreAudioApi;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Native Windows WASAPI / MediaFoundation audio output backend powered by NAudio.
/// Hosts a unified 44.1kHz stereo IEEE float mixer combining:
/// - Looping custom audio files (MP3/WAV/AAC) with glitch-free crossfades.
/// - Procedural warm sine/triangle ambient theme pads.
/// - Zero-asset synthesized console UI SFX matching AetherPlay chimes.
/// </summary>
public sealed class WasapiAudioOutputBackend : IAudioOutputBackend, IDisposable
{
    private const int MixerSampleRate = 44100;
    private const int MixerChannels = 2;

    private readonly ILogger<WasapiAudioOutputBackend> _logger;
    private readonly MixingSampleProvider _mixer;
    private readonly WasapiOut _output;
    private readonly ConcurrentDictionary<long, CustomTrackSlot> _tracks = new();
    private readonly ProceduralAmbientProvider _ambientProvider;
    private readonly object _mixerLock = new();
    private long _nextHandleId;
    private bool _disposed;

    public WasapiAudioOutputBackend(ILogger<WasapiAudioOutputBackend> logger)
    {
        _logger = logger;
        var format = WaveFormat.CreateIeeeFloatWaveFormat(MixerSampleRate, MixerChannels);
        _mixer = new MixingSampleProvider(format) { ReadFully = true };
        _ambientProvider = new ProceduralAmbientProvider(MixerSampleRate);
        _mixer.AddMixerInput(_ambientProvider);

        _output = new WasapiOut(AudioClientShareMode.Shared, useEventSync: false, latency: 60);
        _output.Init(_mixer);
        _output.Play();
    }

    public Task<long> StartCustomTrackAsync(
        string sourceUrl,
        MusicScene scene,
        double initialVolume,
        CancellationToken cancellationToken = default)
    {
        if (_disposed || string.IsNullOrWhiteSpace(sourceUrl))
        {
            return Task.FromResult(0L);
        }

        try
        {
            var reader = new AudioFileReader(sourceUrl);
            ISampleProvider sample = reader;
            if (sample.WaveFormat.Channels == 1)
            {
                sample = new MonoToStereoSampleProvider(sample);
            }

            if (sample.WaveFormat.SampleRate != MixerSampleRate)
            {
                sample = new WdlResamplingSampleProvider(sample, MixerSampleRate);
            }

            var id = Interlocked.Increment(ref _nextHandleId);
            var looping = new FadingLoopSampleProvider(reader, sample, (float)Math.Clamp(initialVolume, 0.0, 1.0));
            var slot = new CustomTrackSlot(id, reader, looping);
            _tracks[id] = slot;

            lock (_mixerLock)
            {
                _mixer.AddMixerInput(looping);
            }

            return Task.FromResult(id);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to open audio file {SourceUrl} for scene {Scene}.", sourceUrl, scene);
            return Task.FromResult(0L);
        }
    }

    public Task FadeTrackVolumeAsync(
        long handleId,
        double targetVolume,
        int durationMs,
        CancellationToken cancellationToken = default)
    {
        if (handleId > 0 && _tracks.TryGetValue(handleId, out var slot))
        {
            slot.Provider.FadeTo((float)Math.Clamp(targetVolume, 0.0, 1.0), durationMs);
        }

        return Task.CompletedTask;
    }

    public async Task StopAndDisposeTrackAsync(
        long handleId,
        int fadeOutMs,
        CancellationToken cancellationToken = default)
    {
        if (handleId <= 0 || !_tracks.TryRemove(handleId, out var slot))
        {
            return;
        }

        if (fadeOutMs > 0)
        {
            slot.Provider.FadeTo(0f, fadeOutMs);
            try
            {
                await Task.Delay(fadeOutMs + 40, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
            }
        }

        lock (_mixerLock)
        {
            _mixer.RemoveMixerInput(slot.Provider);
        }

        slot.Reader.Dispose();
    }

    public Task StartAmbientSceneAsync(
        MusicScene scene,
        ThemeId themeId,
        double targetVolume,
        int fadeInMs,
        CancellationToken cancellationToken = default)
    {
        var chord = ResolveChord(scene, themeId);
        _ambientProvider.Start(chord, (float)Math.Clamp(targetVolume, 0.0, 1.0), fadeInMs);
        return Task.CompletedTask;
    }

    public Task StopAmbientSceneAsync(int fadeOutMs, CancellationToken cancellationToken = default)
    {
        _ambientProvider.Stop(fadeOutMs);
        return Task.CompletedTask;
    }

    public Task SetAmbientVolumeAsync(double targetVolume, int fadeMs, CancellationToken cancellationToken = default)
    {
        _ambientProvider.FadeTo((float)Math.Clamp(targetVolume, 0.0, 1.0), fadeMs);
        return Task.CompletedTask;
    }

    public Task PlaySfxAsync(SfxKind kind, double volume, CancellationToken cancellationToken = default)
    {
        if (_disposed) return Task.CompletedTask;

        var provider = new OneShotSfxProvider(kind, (float)Math.Clamp(volume, 0.0, 1.0), MixerSampleRate);
        lock (_mixerLock)
        {
            _mixer.AddMixerInput(provider);
        }

        return Task.CompletedTask;
    }

    private static float[] ResolveChord(MusicScene scene, ThemeId themeId)
    {
        if (scene == MusicScene.Welcome)
        {
            return [174.61f, 261.63f, 329.63f, 392.0f];
        }

        return themeId switch
        {
            ThemeId.AetherMidnightBlack => [110.0f, 164.81f, 207.65f, 246.94f],
            ThemeId.AetherFlowBlue => [146.83f, 220.0f, 261.63f, 329.63f],
            ThemeId.AetherRetroGrey => [130.81f, 196.0f, 246.94f, 293.66f],
            ThemeId.AetherCosmicRed => [123.47f, 185.0f, 246.94f, 293.66f],
            ThemeId.AetherGalacticPurple => [138.59f, 207.65f, 261.63f, 329.63f],
            _ => [130.81f, 196.0f, 246.94f, 329.63f], // AetherWhiteGold
        };
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;

        foreach (var (_, slot) in _tracks)
        {
            lock (_mixerLock)
            {
                _mixer.RemoveMixerInput(slot.Provider);
            }

            slot.Reader.Dispose();
        }

        _tracks.Clear();
        _output.Stop();
        _output.Dispose();
    }

    private sealed record CustomTrackSlot(long Id, AudioFileReader Reader, FadingLoopSampleProvider Provider);

    private sealed class FadingLoopSampleProvider : ISampleProvider
    {
        private readonly AudioFileReader _reader;
        private readonly ISampleProvider _source;
        private readonly object _lock = new();
        private float _currentGain;
        private float _startGain;
        private float _targetGain;
        private int _fadeTotalSamples;
        private int _fadeElapsedSamples;

        public WaveFormat WaveFormat { get; }

        public FadingLoopSampleProvider(AudioFileReader reader, ISampleProvider source, float initialGain)
        {
            _reader = reader;
            _source = source;
            WaveFormat = source.WaveFormat;
            _currentGain = initialGain;
            _targetGain = initialGain;
        }

        public void FadeTo(float targetGain, int durationMs)
        {
            lock (_lock)
            {
                if (durationMs <= 16)
                {
                    _currentGain = targetGain;
                    _targetGain = targetGain;
                    _fadeTotalSamples = 0;
                    _fadeElapsedSamples = 0;
                    return;
                }

                _startGain = _currentGain;
                _targetGain = targetGain;
                _fadeTotalSamples = Math.Max(1, (int)(WaveFormat.SampleRate * (durationMs / 1000.0)));
                _fadeElapsedSamples = 0;
            }
        }

        public int Read(float[] buffer, int offset, int count)
        {
            var totalRead = 0;
            while (totalRead < count)
            {
                var read = _source.Read(buffer, offset + totalRead, count - totalRead);
                if (read == 0)
                {
                    _reader.Position = 0;
                    read = _source.Read(buffer, offset + totalRead, count - totalRead);
                    if (read == 0) break;
                }

                totalRead += read;
            }

            lock (_lock)
            {
                var channels = WaveFormat.Channels;
                for (var i = 0; i < totalRead; i += channels)
                {
                    if (_fadeTotalSamples > 0 && _fadeElapsedSamples < _fadeTotalSamples)
                    {
                        _fadeElapsedSamples++;
                        var t = (float)_fadeElapsedSamples / _fadeTotalSamples;
                        _currentGain = _startGain + (_targetGain - _startGain) * t;
                        if (_fadeElapsedSamples >= _fadeTotalSamples)
                        {
                            _currentGain = _targetGain;
                            _fadeTotalSamples = 0;
                        }
                    }

                    for (var ch = 0; ch < channels && i + ch < totalRead; ch++)
                    {
                        buffer[offset + i + ch] *= _currentGain;
                    }
                }
            }

            return totalRead;
        }
    }

    private sealed class ProceduralAmbientProvider : ISampleProvider
    {
        private readonly object _lock = new();
        private readonly int _sampleRate;
        private float[] _chord = [174.61f, 261.63f, 329.63f, 392.0f];
        private readonly double[] _phases = new double[3];
        private float _gain;
        private float _startGain;
        private float _targetGain;
        private int _fadeTotalSamples;
        private int _fadeElapsedSamples;
        private bool _active;

        public WaveFormat WaveFormat { get; }

        public ProceduralAmbientProvider(int sampleRate)
        {
            _sampleRate = sampleRate;
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, 2);
        }

        public void Start(float[] chord, float targetVolume, int fadeInMs)
        {
            lock (_lock)
            {
                _chord = chord;
                _active = true;
                FadeToLocked(targetVolume, fadeInMs);
            }
        }

        public void Stop(int fadeOutMs)
        {
            lock (_lock)
            {
                FadeToLocked(0f, fadeOutMs);
                if (fadeOutMs <= 0)
                {
                    _active = false;
                }
            }
        }

        public void FadeTo(float targetVolume, int fadeMs)
        {
            lock (_lock)
            {
                FadeToLocked(targetVolume, fadeMs);
            }
        }

        private void FadeToLocked(float targetGain, int durationMs)
        {
            if (durationMs <= 16)
            {
                _gain = targetGain;
                _targetGain = targetGain;
                _fadeTotalSamples = 0;
                _fadeElapsedSamples = 0;
                if (targetGain <= 0.0001f) _active = false;
                return;
            }

            _startGain = _gain;
            _targetGain = targetGain;
            _fadeTotalSamples = Math.Max(1, (int)(_sampleRate * (durationMs / 1000.0)));
            _fadeElapsedSamples = 0;
        }

        public int Read(float[] buffer, int offset, int count)
        {
            Array.Clear(buffer, offset, count);
            lock (_lock)
            {
                if (!_active && _gain <= 0.0001f)
                {
                    return count;
                }

                for (var i = 0; i < count; i += 2)
                {
                    if (_fadeTotalSamples > 0 && _fadeElapsedSamples < _fadeTotalSamples)
                    {
                        _fadeElapsedSamples++;
                        var t = (float)_fadeElapsedSamples / _fadeTotalSamples;
                        _gain = _startGain + (_targetGain - _startGain) * t;
                        if (_fadeElapsedSamples >= _fadeTotalSamples)
                        {
                            _gain = _targetGain;
                            _fadeTotalSamples = 0;
                            if (_gain <= 0.0001f)
                            {
                                _active = false;
                                break;
                            }
                        }
                    }

                    double mix = 0;
                    for (var voice = 0; voice < 3; voice++)
                    {
                        var freq = _chord[voice % _chord.Length];
                        _phases[voice] += (2.0 * Math.PI * freq) / _sampleRate;
                        if (_phases[voice] > 2.0 * Math.PI) _phases[voice] -= 2.0 * Math.PI;
                        mix += Math.Sin(_phases[voice]) * 0.085;
                    }

                    var sample = (float)(mix * _gain);
                    buffer[offset + i] = sample;
                    if (i + 1 < count) buffer[offset + i + 1] = sample;
                }
            }

            return count;
        }
    }

    private sealed class OneShotSfxProvider : ISampleProvider
    {
        private readonly float[] _pcm;
        private int _cursor;

        public WaveFormat WaveFormat { get; }

        public OneShotSfxProvider(SfxKind kind, float volume, int sampleRate)
        {
            WaveFormat = WaveFormat.CreateIeeeFloatWaveFormat(sampleRate, 2);
            _pcm = RenderSfxStereo(kind, volume, sampleRate);
        }

        public int Read(float[] buffer, int offset, int count)
        {
            var available = Math.Min(count, _pcm.Length - _cursor);
            if (available > 0)
            {
                Array.Copy(_pcm, _cursor, buffer, offset, available);
                _cursor += available;
            }

            return available;
        }

        private static float[] RenderSfxStereo(SfxKind kind, float volume, int sampleRate)
        {
            (double[] notes, double stepSec, double durationSec) = kind switch
            {
                SfxKind.WelcomeStartupChime => ([196.0, 293.66, 369.99, 440.0, 587.33], 0.14, 2.2),
                SfxKind.Navigate => ([560.0], 0.0, 0.09),
                SfxKind.Confirm => ([523.25, 783.99], 0.045, 0.28),
                SfxKind.Back => ([460.0, 280.0], 0.04, 0.16),
                SfxKind.Error => ([220.0, 175.0], 0.07, 0.26),
                SfxKind.Notification => ([587.33, 880.0], 0.085, 0.45),
                SfxKind.Launch => ([261.63, 392.0, 523.25], 0.06, 0.65),
                _ => ([523.25], 0.0, 0.12),
            };

            var totalFrames = (int)(sampleRate * durationSec);
            var pcm = new float[totalFrames * 2];

            for (var n = 0; n < notes.Length; n++)
            {
                var startFrame = (int)(n * stepSec * sampleRate);
                var freq = notes[n];
                var phase = 0.0;
                for (var f = startFrame; f < totalFrames; f++)
                {
                    var localSec = (f - startFrame) / (double)sampleRate;
                    var env = Math.Min(1.0, localSec / 0.012) * Math.Exp(-localSec * 5.2);
                    phase += (2.0 * Math.PI * freq) / sampleRate;
                    var s = (float)(Math.Sin(phase) * env * 0.14 * volume);
                    pcm[f * 2] += s;
                    pcm[f * 2 + 1] += s;
                }
            }

            return pcm;
        }
    }
}
