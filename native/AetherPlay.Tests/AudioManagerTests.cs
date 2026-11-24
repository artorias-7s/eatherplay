using AetherPlay.Core.Models;
using AetherPlay.Services.Audio;
using AetherPlay.Tests.TestDoubles;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AetherPlay.Tests;

public sealed class AudioManagerTests
{
    [Fact]
    public async Task WelcomeToMainMenuTransition_StopsWelcomeAndPlaysOnlyMainMenu()
    {
        var backend = new FakeAudioOutputBackend();
        var audio = new AudioManager(backend, NullLogger<AudioManager>.Instance);

        await audio.SetWelcomeCustomAudioAsync("C:\\Music\\welcome.mp3");
        await audio.SetCustomAudioAsync("C:\\Music\\menu.mp3");

        await audio.SetMusicSceneAsync(MusicScene.Welcome);
        await audio.UnlockAndStartAsync();

        var welcomeState = audio.GetMusicState();
        Assert.Equal(MusicScene.Welcome, welcomeState.Scene);
        Assert.Equal(1, backend.ActiveTracks.Count);
        Assert.Equal("C:\\Music\\welcome.mp3", backend.ActiveTracks[0].SourceUrl);

        // Transition to Main Menu -> Welcome track MUST be stopped/disposed and only menu.mp3 active.
        await audio.SetMusicSceneAsync(MusicScene.Dashboard);

        var menuState = audio.GetMusicState();
        Assert.Equal(MusicScene.Dashboard, menuState.Scene);
        Assert.Equal(1, menuState.ActiveAudioCount);
        Assert.Equal(0, menuState.FadingOutCount);
        Assert.Single(backend.ActiveTracks);
        Assert.Equal("C:\\Music\\menu.mp3", backend.ActiveTracks[0].SourceUrl);
        Assert.True(backend.Tracks.Values.First(t => t.SourceUrl == "C:\\Music\\welcome.mp3").Disposed);
    }

    [Fact]
    public async Task RapidSceneTransitions_NeverLeaveDuplicateTracksPlaying()
    {
        var backend = new FakeAudioOutputBackend();
        var audio = new AudioManager(backend, NullLogger<AudioManager>.Instance);

        await audio.SetWelcomeCustomAudioAsync("C:\\Music\\welcome.mp3");
        await audio.SetCustomAudioAsync("C:\\Music\\menu.mp3");
        await audio.UnlockAndStartAsync();

        await audio.SetMusicSceneAsync(MusicScene.Dashboard);
        await audio.SetMusicSceneAsync(MusicScene.Welcome);
        await audio.SetMusicSceneAsync(MusicScene.Dashboard);

        Assert.Single(backend.ActiveTracks);
        Assert.Equal("C:\\Music\\menu.mp3", backend.ActiveTracks[0].SourceUrl);
        Assert.Equal(1, audio.GetMusicState().ActiveAudioCount);
    }

    [Fact]
    public async Task AmbientWelcomeToDashboard_SwitchesSceneAndDoesNotStackCustomTracks()
    {
        var backend = new FakeAudioOutputBackend();
        var audio = new AudioManager(backend, NullLogger<AudioManager>.Instance);

        await audio.UnlockAndStartAsync();
        Assert.True(backend.AmbientCurrentlyRunning);
        Assert.Equal(MusicScene.Welcome, backend.ActiveAmbientScene);

        await audio.SetMusicSceneAsync(MusicScene.Dashboard);
        Assert.True(backend.AmbientCurrentlyRunning);
        Assert.Equal(MusicScene.Dashboard, backend.ActiveAmbientScene);

        // Switching to custom track stops ambient completely.
        await audio.SetCustomAudioAsync("C:\\Music\\theme.mp3");
        Assert.False(backend.AmbientCurrentlyRunning);
        Assert.Single(backend.ActiveTracks);
    }

    [Fact]
    public async Task StandaloneOverlayMode_SilencesAndDisposesAllMusic()
    {
        var backend = new FakeAudioOutputBackend();
        var audio = new AudioManager(backend, NullLogger<AudioManager>.Instance);

        await audio.SetWelcomeCustomAudioAsync("C:\\Music\\welcome.mp3");
        await audio.UnlockAndStartAsync();
        Assert.Single(backend.ActiveTracks);

        await audio.SetStandaloneOverlayModeAsync(true);
        Assert.Empty(backend.ActiveTracks);
        Assert.False(audio.IsMusicPlaying);
    }
}
