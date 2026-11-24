using System.Collections.ObjectModel;
using AetherPlay.Core.Models;
using AetherPlay.Core.Security;
using AetherPlay.Services.Abstractions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace AetherPlay.App.ViewModels;

public enum WelcomeStage
{
    Greeting,
    AccountPicker,
    SignIn,
    Register,
    VerifyEmail,
}

public sealed partial class WelcomeViewModel : ObservableObject
{
    private readonly IAudioManager _audio;
    private readonly ISupabaseCloudService _cloud;
    private readonly ISecureStorageService _secrets;

    [ObservableProperty]
    private WelcomeStage _stage = WelcomeStage.Greeting;

    [ObservableProperty]
    private string _clockTime = DateTime.Now.ToString("HH:mm");

    [ObservableProperty]
    private string _clockDate = DateTime.Now.ToString("dddd, MMMM d");

    [ObservableProperty]
    private string _greetingLine = "Welcome back to AetherPlay";

    [ObservableProperty]
    private string _controllerPromptHint = "Press A / Enter or click Enter Console";

    [ObservableProperty]
    private bool _hasSavedAccounts;

    [ObservableProperty]
    private string _signInIdentifier = string.Empty;

    [ObservableProperty]
    private string _signInPassword = string.Empty;

    [ObservableProperty]
    private string _registerUsername = string.Empty;

    [ObservableProperty]
    private string _registerEmail = string.Empty;

    [ObservableProperty]
    private string _registerPassword = string.Empty;

    [ObservableProperty]
    private bool _acceptedTerms;

    [ObservableProperty]
    private string _verifyEmailAddress = string.Empty;

    [ObservableProperty]
    private string _authError = string.Empty;

    [ObservableProperty]
    private string _authNotice = string.Empty;

    [ObservableProperty]
    private bool _isBusy;

    [ObservableProperty]
    private string _welcomeAudioLabel = "Ambient Console Theme";

    public ObservableCollection<UserProfile> SavedAccounts { get; } = [];

    public event EventHandler<UserProfile>? ProfileEntered;
    public event EventHandler? PickWelcomeAudioRequested;
    public event EventHandler? ClearWelcomeAudioRequested;

    public WelcomeViewModel(
        IAudioManager audio,
        ISupabaseCloudService cloud,
        ISecureStorageService secrets)
    {
        _audio = audio;
        _cloud = cloud;
        _secrets = secrets;
        RefreshClock();
    }

    public bool IsGreetingStage => Stage == WelcomeStage.Greeting;
    public bool IsAccountPickerStage => Stage == WelcomeStage.AccountPicker;
    public bool IsSignInStage => Stage == WelcomeStage.SignIn;
    public bool IsRegisterStage => Stage == WelcomeStage.Register;
    public bool IsVerifyEmailStage => Stage == WelcomeStage.VerifyEmail;

    partial void OnStageChanged(WelcomeStage value)
    {
        OnPropertyChanged(nameof(IsGreetingStage));
        OnPropertyChanged(nameof(IsAccountPickerStage));
        OnPropertyChanged(nameof(IsSignInStage));
        OnPropertyChanged(nameof(IsRegisterStage));
        OnPropertyChanged(nameof(IsVerifyEmailStage));
        AuthError = string.Empty;
        AuthNotice = string.Empty;
    }

    public void RefreshClock()
    {
        var now = DateTime.Now;
        ClockTime = now.ToString("HH:mm");
        ClockDate = now.ToString("dddd, MMMM d");
        GreetingLine = now.Hour switch
        {
            < 12 => "Good morning, Player",
            < 18 => "Good afternoon, Player",
            _ => "Good evening, Player",
        };
    }

    public void LoadSavedAccounts(IEnumerable<UserProfile> accounts, string welcomeAudioName)
    {
        SavedAccounts.Clear();
        foreach (var account in accounts)
        {
            SavedAccounts.Add(account);
        }

        HasSavedAccounts = SavedAccounts.Count > 0;
        WelcomeAudioLabel = string.IsNullOrWhiteSpace(welcomeAudioName)
            ? "Ambient Console Theme"
            : welcomeAudioName;
    }

    [RelayCommand]
    private void EnterConsole()
    {
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        if (SavedAccounts.Count == 1 && !string.IsNullOrWhiteSpace(SavedAccounts[0].Username))
        {
            ProfileEntered?.Invoke(this, SavedAccounts[0]);
            return;
        }

        Stage = SavedAccounts.Count > 0 ? WelcomeStage.AccountPicker : WelcomeStage.SignIn;
    }

    [RelayCommand]
    private void SelectAccount(UserProfile? profile)
    {
        if (profile is null) return;
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        ProfileEntered?.Invoke(this, profile);
    }

    [RelayCommand]
    private void ShowSignIn()
    {
        _ = _audio.PlaySfxAsync(SfxKind.Move);
        Stage = WelcomeStage.SignIn;
    }

    [RelayCommand]
    private void ShowRegister()
    {
        _ = _audio.PlaySfxAsync(SfxKind.Move);
        Stage = WelcomeStage.Register;
    }

    [RelayCommand]
    private void ShowAccountPicker()
    {
        _ = _audio.PlaySfxAsync(SfxKind.Back);
        Stage = SavedAccounts.Count > 0 ? WelcomeStage.AccountPicker : WelcomeStage.Greeting;
    }

    [RelayCommand]
    private async Task SubmitSignInAsync()
    {
        if (IsBusy) return;
        AuthError = string.Empty;
        AuthNotice = string.Empty;

        var identifier = SignInIdentifier.Trim();
        if (string.IsNullOrWhiteSpace(identifier))
        {
            AuthError = "Enter your email address or Gamertag.";
            return;
        }

        if (_cloud.IsConfigured && !string.IsNullOrWhiteSpace(SignInPassword))
        {
            IsBusy = true;
            try
            {
                var (cloudProfile, session) = await _cloud.SignInAsync(identifier, SignInPassword);
                await _secrets.SetSecretAsync(AppConstants.SecretSupabaseSession, session.RefreshToken);
                await _audio.PlaySfxAsync(SfxKind.Confirm);
                ProfileEntered?.Invoke(this, cloudProfile);
                return;
            }
            catch (Exception ex)
            {
                AuthError = ex.Message;
                return;
            }
            finally
            {
                IsBusy = false;
            }
        }

        var existing = SavedAccounts.FirstOrDefault(a =>
            string.Equals(a.Email, identifier, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(a.Username, identifier, StringComparison.OrdinalIgnoreCase) ||
            string.Equals($"{a.Username}{a.TagCode}", identifier, StringComparison.OrdinalIgnoreCase));

        if (existing is not null)
        {
            _ = _audio.PlaySfxAsync(SfxKind.Confirm);
            ProfileEntered?.Invoke(this, existing);
            return;
        }

        var displayName = identifier.Contains('@') ? identifier.Split('@')[0] : identifier.Split('#')[0];
        var profile = new UserProfile
        {
            Id = $"local-{Guid.NewGuid():N}",
            Username = string.IsNullOrWhiteSpace(displayName) ? "Player" : displayName,
            TagCode = $"#{Random.Shared.Next(10000, 99999)}",
            Email = identifier.Contains('@') ? identifier : null,
            AccentColor = "#3B82F6",
            ProfileEffect = ProfileEffectId.NeonPulse,
            Status = PresenceStatus.Online,
            IsCloudAccount = false,
        };

        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        ProfileEntered?.Invoke(this, profile);
    }

    [RelayCommand]
    private async Task SubmitRegisterAsync()
    {
        if (IsBusy) return;
        AuthError = string.Empty;
        AuthNotice = string.Empty;

        var username = RegisterUsername.Trim();
        if (username.Length < 2)
        {
            AuthError = "Gamertag must be at least 2 characters.";
            return;
        }

        if (!AcceptedTerms)
        {
            AuthError = "Accept the community terms to create a profile.";
            return;
        }

        var nowIso = DateTimeOffset.UtcNow.ToString("O");
        if (_cloud.IsConfigured && !string.IsNullOrWhiteSpace(RegisterEmail) && !string.IsNullOrWhiteSpace(RegisterPassword))
        {
            IsBusy = true;
            try
            {
                var res = await _cloud.SignUpAsync(RegisterEmail, RegisterPassword, username, nowIso);
                if (res.RequiresEmailVerification)
                {
                    VerifyEmailAddress = res.Email;
                    Stage = WelcomeStage.VerifyEmail;
                    AuthNotice = $"Verification email sent to {res.Email}. Confirm your inbox, then sign in.";
                    return;
                }

                if (res.Session is not null)
                {
                    await _secrets.SetSecretAsync(AppConstants.SecretSupabaseSession, res.Session.RefreshToken);
                }

                if (res.Profile is not null)
                {
                    await _audio.PlaySfxAsync(SfxKind.Confirm);
                    ProfileEntered?.Invoke(this, res.Profile);
                    return;
                }
            }
            catch (Exception ex)
            {
                AuthError = ex.Message;
                return;
            }
            finally
            {
                IsBusy = false;
            }
        }

        var profile = new UserProfile
        {
            Id = $"local-{Guid.NewGuid():N}",
            Username = username,
            TagCode = $"#{Random.Shared.Next(10000, 99999)}",
            Email = string.IsNullOrWhiteSpace(RegisterEmail) ? null : RegisterEmail.Trim(),
            AccentColor = "#F5C451",
            ProfileEffect = ProfileEffectId.CosmicAurora,
            Status = PresenceStatus.Online,
            IsCloudAccount = false,
            TermsAcceptedAt = nowIso,
        };

        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        ProfileEntered?.Invoke(this, profile);
    }

    [RelayCommand]
    private async Task ResendVerificationAsync()
    {
        if (string.IsNullOrWhiteSpace(VerifyEmailAddress)) return;
        try
        {
            await _cloud.ResendVerificationEmailAsync(VerifyEmailAddress);
            AuthNotice = $"Resent verification email to {VerifyEmailAddress}.";
        }
        catch (Exception ex)
        {
            AuthError = ex.Message;
        }
    }

    [RelayCommand]
    private void ContinueOfflineGuest()
    {
        _ = _audio.PlaySfxAsync(SfxKind.Confirm);
        var guest = SavedAccounts.FirstOrDefault() ?? new UserProfile
        {
            Id = "local-guest",
            Username = "AetherPlayer",
            TagCode = "#00001",
            AccentColor = "#3B82F6",
            ProfileEffect = ProfileEffectId.None,
            Status = PresenceStatus.Online,
        };
        ProfileEntered?.Invoke(this, guest);
    }

    [RelayCommand]
    private void PickWelcomeAudio() => PickWelcomeAudioRequested?.Invoke(this, EventArgs.Empty);

    [RelayCommand]
    private void ClearWelcomeAudio() => ClearWelcomeAudioRequested?.Invoke(this, EventArgs.Empty);

    public bool HandleBackNavigation()
    {
        switch (Stage)
        {
            case WelcomeStage.VerifyEmail:
                Stage = WelcomeStage.Register;
                return true;
            case WelcomeStage.SignIn:
            case WelcomeStage.Register:
                Stage = SavedAccounts.Count > 0 ? WelcomeStage.AccountPicker : WelcomeStage.Greeting;
                return true;
            case WelcomeStage.AccountPicker:
                Stage = WelcomeStage.Greeting;
                return true;
            default:
                return false;
        }
    }
}
