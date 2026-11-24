using System.ComponentModel;
using System.Numerics;
using AetherPlay.App.ViewModels;
using AetherPlay.Core.Models;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;

namespace AetherPlay.App.Views;

public sealed partial class WelcomeView : UserControl
{
    private WelcomeViewModel? _vm;

    public WelcomeView()
    {
        InitializeComponent();
        Loaded += (_, _) => StartEmblemBreathing();
    }

    public void Bind(WelcomeViewModel vm)
    {
        if (_vm is not null)
        {
            _vm.PropertyChanged -= OnVmPropertyChanged;
        }

        _vm = vm;
        _vm.PropertyChanged += OnVmPropertyChanged;
        SavedAccountsItems.ItemsSource = _vm.SavedAccounts;
        SyncAll();
    }

    private void OnVmPropertyChanged(object? sender, PropertyChangedEventArgs e) => SyncAll();

    private void SyncAll()
    {
        if (_vm is null) return;

        ClockTimeText.Text = _vm.ClockTime;
        ClockDateText.Text = _vm.ClockDate.ToUpperInvariant();
        GreetingHeadlineText.Text = _vm.GreetingLine;
        PromptHintText.Text = _vm.ControllerPromptHint;
        WelcomeAudioText.Text = _vm.WelcomeAudioLabel;

        GreetingPanel.Visibility = _vm.IsGreetingStage ? Visibility.Visible : Visibility.Collapsed;
        AccountPickerPanel.Visibility = _vm.IsAccountPickerStage ? Visibility.Visible : Visibility.Collapsed;
        SignInPanel.Visibility = _vm.IsSignInStage ? Visibility.Visible : Visibility.Collapsed;
        RegisterPanel.Visibility = _vm.IsRegisterStage ? Visibility.Visible : Visibility.Collapsed;
        VerifyEmailPanel.Visibility = _vm.IsVerifyEmailStage ? Visibility.Visible : Visibility.Collapsed;

        VerifyEmailAddressText.Text = string.IsNullOrWhiteSpace(_vm.VerifyEmailAddress)
            ? "Confirm the verification link sent to your email address, then return to Sign In."
            : $"We sent a confirmation link to {_vm.VerifyEmailAddress}. Verify your email, then return to Sign In.";
        VerifyNoticeText.Text = _vm.AuthNotice;
        VerifyNoticeText.Visibility = string.IsNullOrWhiteSpace(_vm.AuthNotice) ? Visibility.Collapsed : Visibility.Visible;
        VerifyErrorText.Text = _vm.AuthError;
        VerifyErrorText.Visibility = string.IsNullOrWhiteSpace(_vm.AuthError) ? Visibility.Collapsed : Visibility.Visible;

        SignInErrorText.Text = _vm.AuthError;
        SignInErrorText.Visibility = string.IsNullOrWhiteSpace(_vm.AuthError) ? Visibility.Collapsed : Visibility.Visible;
        RegisterErrorText.Text = _vm.AuthError;
        RegisterErrorText.Visibility = string.IsNullOrWhiteSpace(_vm.AuthError) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void StartEmblemBreathing()
    {
        var visual = ElementCompositionPreview.GetElementVisual(EmblemContainer);
        var c = visual.Compositor;
        visual.CenterPoint = new Vector3(64f, 64f, 0f);
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.42f, 0f), new Vector2(0.58f, 1f));
        var scale = c.CreateVector3KeyFrameAnimation();
        scale.InsertKeyFrame(0f, new Vector3(0.97f, 0.97f, 1f), ease);
        scale.InsertKeyFrame(0.5f, new Vector3(1.04f, 1.04f, 1f), ease);
        scale.InsertKeyFrame(1f, new Vector3(0.97f, 0.97f, 1f), ease);
        scale.Duration = TimeSpan.FromSeconds(4.2);
        scale.IterationBehavior = AnimationIterationBehavior.Forever;
        visual.StartAnimation(nameof(Visual.Scale), scale);
    }

    private void OnEnterConsoleClicked(object sender, RoutedEventArgs e) => _vm?.EnterConsoleCommand.Execute(null);
    private void OnPickWelcomeAudioClicked(object sender, RoutedEventArgs e) => _vm?.PickWelcomeAudioCommand.Execute(null);
    private void OnShowSignInClicked(object sender, RoutedEventArgs e) => _vm?.ShowSignInCommand.Execute(null);
    private void OnShowRegisterClicked(object sender, RoutedEventArgs e) => _vm?.ShowRegisterCommand.Execute(null);
    private void OnContinueGuestClicked(object sender, RoutedEventArgs e) => _vm?.ContinueOfflineGuestCommand.Execute(null);
    private void OnBackFromAuthClicked(object sender, RoutedEventArgs e) => _vm?.ShowAccountPickerCommand.Execute(null);
    private void OnResendVerificationClicked(object sender, RoutedEventArgs e) => _vm?.ResendVerificationCommand.Execute(null);

    private void OnAccountTileClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: UserProfile profile })
        {
            _vm?.SelectAccountCommand.Execute(profile);
        }
    }

    private void OnSubmitSignInClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.SignInIdentifier = SignInIdBox.Text;
        _vm.SignInPassword = SignInPasswordBox.Password;
        _vm.SubmitSignInCommand.Execute(null);
    }

    private void OnSubmitRegisterClicked(object sender, RoutedEventArgs e)
    {
        if (_vm is null) return;
        _vm.RegisterUsername = RegUsernameBox.Text;
        _vm.RegisterEmail = RegEmailBox.Text;
        _vm.RegisterPassword = RegPasswordBox.Password;
        _vm.AcceptedTerms = RegTermsCheck.IsChecked == true;
        _vm.SubmitRegisterCommand.Execute(null);
    }
}
