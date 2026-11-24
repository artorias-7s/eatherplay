using AetherPlay.App.Services;
using AetherPlay.App.ViewModels;
using AetherPlay.Infrastructure.Configuration;
using AetherPlay.Infrastructure.Logging;
using AetherPlay.Infrastructure.Persistence;
using AetherPlay.Infrastructure.Security;
using AetherPlay.Infrastructure.Services;
using AetherPlay.Infrastructure.Windows;
using AetherPlay.Services.Abstractions;
using AetherPlay.Services.Audio;
using AetherPlay.Services.Controller;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.UI.Xaml;

namespace AetherPlay.App;

public partial class App : Application
{
    private IHost? _host;
    private MainWindow? _mainWindow;

    public IServiceProvider Services => _host?.Services
        ?? throw new InvalidOperationException("Application host has not been initialized.");

    public App()
    {
        InitializeComponent();
    }

    protected override async void OnLaunched(LaunchActivatedEventArgs args)
    {
        var baseDir = AppContext.BaseDirectory;
        var config = new ConfigurationBuilder()
            .SetBasePath(baseDir)
            .AddJsonFile("appsettings.json", optional: false, reloadOnChange: false)
            .AddEnvironmentVariables(prefix: "AETHERPLAY_")
            .Build();

        var options = config.GetSection(AetherPlayOptions.SectionName).Get<AetherPlayOptions>()
            ?? new AetherPlayOptions();

        var dataDir = options.ResolveDataDirectory();
        var logDir = options.ResolveLogDirectory();
        Directory.CreateDirectory(dataDir);
        Directory.CreateDirectory(logDir);

        _host = Host.CreateDefaultBuilder()
            .ConfigureLogging(logging =>
            {
                logging.ClearProviders();
                logging.SetMinimumLevel(LogLevel.Information);
                logging.AddProvider(new RollingFileLoggerProvider(logDir, LogLevel.Information));
            })
            .ConfigureServices(services =>
            {
                services.AddSingleton<IConfiguration>(config);
                services.AddSingleton(options);
                services.AddSingleton(_ => new HttpClient { Timeout = TimeSpan.FromSeconds(30) });

                // Stage 1: Foundation (SQLite + DPAPI Secure Storage)
                services.AddSingleton(_ => new SqliteConnectionFactory(options.ResolveDatabasePath()));
                services.AddSingleton<ILauncherRepository, SqliteLauncherRepository>();
                services.AddSingleton<ISecureStorageService>(sp =>
                    new DpapiSecureStorageService(
                        options.ResolveVaultPath(),
                        sp.GetRequiredService<ILogger<DpapiSecureStorageService>>()));
                services.AddSingleton<ITimeProvider, SystemTimeProvider>();

                // Stage 2: Native Windows Audio & Controller Backends + Centralized Managers
                services.AddSingleton<WindowsGamingInputBackend>();
                services.AddSingleton<XInputGamepadBackend>();
                services.AddSingleton<IGamepadBackend, CompositeGamepadBackend>();
                services.AddSingleton<IHapticsBackend, HidSharpRumbleBackend>();
                services.AddSingleton<IAudioOutputBackend, WasapiAudioOutputBackend>();
                services.AddSingleton<IAudioManager, AudioManager>();
                services.AddSingleton<IControllerInputManager, ControllerInputManager>();

                // Stage 4: Cloud Sync, Game Discovery, Artwork, Steam, Voice Party, Capture, Updater & Toasts
                services.AddSingleton<ISupabaseCloudService, SupabaseCloudService>();
                services.AddSingleton<IGameScannerService, GameScannerService>();
                services.AddSingleton<IArtworkFetcherService, SteamGridArtworkService>();
                services.AddSingleton<ISteamService, SteamWebApiService>();
                services.AddSingleton<IGitHubUpdaterService, GitHubReleasesUpdaterService>();
                services.AddSingleton<IScreenCaptureService, WindowsScreenCaptureService>();
                services.AddSingleton<IVoicePartyService, SipSorceryVoicePartyService>();
                services.AddSingleton<INativeToastService, WindowsAppNotificationService>();

                // Stage 3: Native UI Services, ViewModels, and Shell Window
                services.AddSingleton<UiDispatcher>();
                services.AddSingleton<UiThemeService>();
                services.AddSingleton<WelcomeViewModel>();
                services.AddSingleton<SettingsViewModel>();
                services.AddSingleton<FriendsViewModel>();
                services.AddSingleton<ProfileViewModel>();
                services.AddSingleton<OverlayViewModel>();
                services.AddSingleton<MainLauncherViewModel>();
                services.AddSingleton<MainWindow>();
            })
            .Build();

        var repo = Services.GetRequiredService<ILauncherRepository>();
        await repo.InitializeAsync();

        var vm = Services.GetRequiredService<MainLauncherViewModel>();
        _mainWindow = Services.GetRequiredService<MainWindow>();
        _mainWindow.Closed += async (_, _) =>
        {
            await vm.ShutdownAsync();
            if (_host is not null)
            {
                await _host.StopAsync();
                _host.Dispose();
            }
        };
        _mainWindow.Activate();

        await vm.InitializeAsync();
    }
}
