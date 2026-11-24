using System.Numerics;
using AetherPlay.App.Helpers;
using AetherPlay.Core.Models;
using AetherPlay.Core.Themes;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;

namespace AetherPlay.App.Controls;

public sealed partial class GameCardControl : UserControl
{
    private const double MaxTiltDeg = 9.5;

    public static readonly DependencyProperty GameProperty =
        DependencyProperty.Register(nameof(Game), typeof(ExeGame), typeof(GameCardControl),
            new PropertyMetadata(null, OnVisualPropChanged));

    public static readonly DependencyProperty ThemeIdProperty =
        DependencyProperty.Register(nameof(ThemeId), typeof(ThemeId), typeof(GameCardControl),
            new PropertyMetadata(ThemeId.AetherWhiteGold, OnVisualPropChanged));

    public static readonly DependencyProperty IsSelectedProperty =
        DependencyProperty.Register(nameof(IsSelected), typeof(bool), typeof(GameCardControl),
            new PropertyMetadata(false, OnSelectionChanged));

    public static readonly DependencyProperty GameRunningProperty =
        DependencyProperty.Register(nameof(GameRunning), typeof(bool), typeof(GameCardControl),
            new PropertyMetadata(false, OnVisualPropChanged));

    private bool _hovered;
    private double _curTiltX;
    private double _curTiltY;
    private string _loadedCoverUrl = string.Empty;

    public ExeGame? Game
    {
        get => (ExeGame?)GetValue(GameProperty);
        set => SetValue(GameProperty, value);
    }

    public ThemeId ThemeId
    {
        get => (ThemeId)GetValue(ThemeIdProperty);
        set => SetValue(ThemeIdProperty, value);
    }

    public bool IsSelected
    {
        get => (bool)GetValue(IsSelectedProperty);
        set => SetValue(IsSelectedProperty, value);
    }

    public bool GameRunning
    {
        get => (bool)GetValue(GameRunningProperty);
        set => SetValue(GameRunningProperty, value);
    }

    public event EventHandler<ExeGame>? CardSelected;
    public event EventHandler<ExeGame>? CardLaunched;

    public GameCardControl()
    {
        InitializeComponent();
        Loaded += (_, _) =>
        {
            UpdateContent();
            UpdateSelectionVisuals(animate: false);
        };
    }

    private static void OnVisualPropChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is GameCardControl card)
        {
            card.UpdateContent();
            card.UpdateSelectionVisuals(animate: true);
        }
    }

    private static void OnSelectionChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is GameCardControl card)
        {
            var nowSelected = e.NewValue is true;
            card.UpdateSelectionVisuals(animate: true);
            if (nowSelected && !card.GameRunning)
            {
                card.TriggerFocusSheen();
            }
            else if (!nowSelected)
            {
                card.ApplyNormalizedTilt(0, 0);
            }
        }
    }

    public void ApplyNormalizedTilt(double nx, double ny)
    {
        if (!IsSelected || GameRunning)
        {
            nx = 0;
            ny = 0;
        }

        nx = Math.Clamp(nx, -1.0, 1.0);
        ny = Math.Clamp(ny, -1.0, 1.0);

        // Smooth lerp smoothing for 60Hz right-stick input
        _curTiltX += (nx - _curTiltX) * 0.25;
        _curTiltY += (ny - _curTiltY) * 0.25;

        if (Math.Abs(nx) < 0.001 && Math.Abs(_curTiltX) < 0.002) _curTiltX = 0;
        if (Math.Abs(ny) < 0.001 && Math.Abs(_curTiltY) < 0.002) _curTiltY = 0;

        CardProjection.RotationY = _curTiltX * MaxTiltDeg;
        CardProjection.RotationX = -_curTiltY * MaxTiltDeg;
        var mag = Math.Min(1.0, Math.Sqrt(_curTiltX * _curTiltX + _curTiltY * _curTiltY));
        DynamicSheen.Opacity = IsSelected && !GameRunning ? mag * 0.52 : 0.0;
    }

    private void UpdateContent()
    {
        if (Game is null) return;

        var sourceLabel = Game.Source switch
        {
            GameSource.Steam => "STEAM",
            GameSource.Epic => "EPIC",
            _ => "PC",
        };

        SourceBadgeText.Text = sourceLabel;
        FallbackSourceText.Text = sourceLabel;
        FallbackTitleText.Text = Game.Title;
        TitleText.Text = Game.Title;

        if (!string.Equals(_loadedCoverUrl, Game.CoverUrl, StringComparison.Ordinal))
        {
            _loadedCoverUrl = Game.CoverUrl;
            if (!string.IsNullOrWhiteSpace(Game.CoverUrl) &&
                Uri.TryCreate(Game.CoverUrl, UriKind.RelativeOrAbsolute, out var uri))
            {
                CoverImage.Visibility = Visibility.Visible;
                CoverImage.Source = new BitmapImage(uri);
            }
            else
            {
                CoverImage.Source = null;
                CoverImage.Visibility = Visibility.Collapsed;
                FallbackLayer.Visibility = Visibility.Visible;
            }
        }
    }

    private void UpdateSelectionVisuals(bool animate)
    {
        var theme = ThemeCatalog.Get(ThemeId);
        var activeHighlight = IsSelected || _hovered;

        PlayPillButton.Visibility = IsSelected ? Visibility.Visible : Visibility.Collapsed;

        if (activeHighlight)
        {
            var grad = new LinearGradientBrush
            {
                StartPoint = new Windows.Foundation.Point(0, 0),
                EndPoint = new Windows.Foundation.Point(1, 1),
            };
            grad.GradientStops.Add(new GradientStop { Color = ColorUtils.ParseHex(theme.AccentHex), Offset = 0.0 });
            grad.GradientStops.Add(new GradientStop { Color = Windows.UI.Color.FromArgb(255, 255, 255, 255), Offset = 0.45 });
            grad.GradientStops.Add(new GradientStop { Color = ColorUtils.ParseHex(theme.SecondaryHex), Offset = 1.0 });
            OuterFrame.Background = grad;

            AmbientGlow.Background = ColorUtils.BrushFromHex(theme.AccentHex, 54);
            AmbientGlow.Opacity = GameRunning ? 0.0 : 0.9;
        }
        else
        {
            OuterFrame.Background = ColorUtils.BrushFromHex("#FFFFFF", 26);
            AmbientGlow.Opacity = 0.0;
        }

        var targetScale = IsSelected ? 1.12f : (_hovered ? 0.98f : 0.92f);
        var targetY = IsSelected ? -8f : (_hovered ? -2f : 0f);
        var targetOpacity = IsSelected ? 1.0f : (_hovered ? 0.92f : 0.72f);

        var visual = ElementCompositionPreview.GetElementVisual(this);
        visual.CenterPoint = new Vector3((float)(Width / 2), (float)(Height / 2), 0f);
        Canvas.SetZIndex(this, IsSelected ? 20 : (_hovered ? 10 : 1));

        if (!animate)
        {
            visual.Scale = new Vector3(targetScale, targetScale, 1f);
            visual.Offset = new Vector3(0f, targetY, 0f);
            visual.Opacity = targetOpacity;
            return;
        }

        var c = visual.Compositor;
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.16f, 1f), new Vector2(0.3f, 1f));

        var scaleAnim = c.CreateVector3KeyFrameAnimation();
        scaleAnim.InsertKeyFrame(1f, new Vector3(targetScale, targetScale, 1f), ease);
        scaleAnim.Duration = TimeSpan.FromMilliseconds(380);
        visual.StartAnimation(nameof(Visual.Scale), scaleAnim);

        var offsetAnim = c.CreateVector3KeyFrameAnimation();
        offsetAnim.InsertKeyFrame(1f, new Vector3(0f, targetY, 0f), ease);
        offsetAnim.Duration = TimeSpan.FromMilliseconds(380);
        visual.StartAnimation(nameof(Visual.Offset), offsetAnim);

        var opacityAnim = c.CreateScalarKeyFrameAnimation();
        opacityAnim.InsertKeyFrame(1f, targetOpacity, ease);
        opacityAnim.Duration = TimeSpan.FromMilliseconds(320);
        visual.StartAnimation(nameof(Visual.Opacity), opacityAnim);
    }

    private void TriggerFocusSheen()
    {
        var visual = ElementCompositionPreview.GetElementVisual(FocusSheenSweep);
        var c = visual.Compositor;
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.16f, 1f), new Vector2(0.3f, 1f));

        var offsetAnim = c.CreateVector3KeyFrameAnimation();
        offsetAnim.InsertKeyFrame(0f, new Vector3(-160f, 0f, 0f));
        offsetAnim.InsertKeyFrame(1f, new Vector3(360f, 0f, 0f), ease);
        offsetAnim.Duration = TimeSpan.FromMilliseconds(780);

        var opacityAnim = c.CreateScalarKeyFrameAnimation();
        opacityAnim.InsertKeyFrame(0f, 0f);
        opacityAnim.InsertKeyFrame(0.18f, 1f);
        opacityAnim.InsertKeyFrame(0.82f, 0.9f);
        opacityAnim.InsertKeyFrame(1f, 0f);
        opacityAnim.Duration = TimeSpan.FromMilliseconds(780);

        visual.StartAnimation(nameof(Visual.Offset), offsetAnim);
        visual.StartAnimation(nameof(Visual.Opacity), opacityAnim);
    }

    private void OnCoverImageOpened(object sender, RoutedEventArgs e)
    {
        FallbackLayer.Visibility = Visibility.Collapsed;
    }

    private void OnCoverImageFailed(object sender, ExceptionRoutedEventArgs e)
    {
        CoverImage.Visibility = Visibility.Collapsed;
        FallbackLayer.Visibility = Visibility.Visible;
    }

    private void OnPointerEntered(object sender, PointerRoutedEventArgs e)
    {
        _hovered = true;
        UpdateSelectionVisuals(animate: true);
    }

    private void OnPointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (!IsSelected || GameRunning || ActualWidth <= 0 || ActualHeight <= 0) return;
        var pt = e.GetCurrentPoint(this).Position;
        var nx = Math.Clamp((pt.X / ActualWidth) * 2.0 - 1.0, -1.0, 1.0);
        var ny = Math.Clamp((pt.Y / ActualHeight) * 2.0 - 1.0, -1.0, 1.0);
        ApplyNormalizedTilt(nx, ny);
    }

    private void OnPointerExited(object sender, PointerRoutedEventArgs e)
    {
        _hovered = false;
        UpdateSelectionVisuals(animate: true);
        ApplyNormalizedTilt(0, 0);
    }

    private void OnCardTapped(object sender, TappedRoutedEventArgs e)
    {
        if (Game is null) return;
        if (IsSelected) CardLaunched?.Invoke(this, Game);
        else CardSelected?.Invoke(this, Game);
    }

    private void OnPlayClicked(object sender, RoutedEventArgs e)
    {
        if (Game is not null)
        {
            CardLaunched?.Invoke(this, Game);
        }
    }
}
