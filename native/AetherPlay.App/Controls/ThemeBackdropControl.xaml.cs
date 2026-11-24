using System.Numerics;
using AetherPlay.App.Helpers;
using AetherPlay.Core.Models;
using AetherPlay.Core.Themes;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using Windows.Media.Core;

namespace AetherPlay.App.Controls;

/// <summary>
/// Reproduces ThemeBackdrop.tsx natively:
/// - Composition radial nebula glows per ConsoleThemeDefinition
/// - 42 hardware-animated ambient particles + soft sine wave layers
/// - Dual-slot 850ms crossfade + 1600ms Ken Burns zoom (1.035 -> 1.0) for Dynamic Game Artwork
/// - Pauses all ambient & Ken Burns motion during GameRunning standby
/// </summary>
public sealed partial class ThemeBackdropControl : UserControl
{
    public static readonly DependencyProperty ThemeIdProperty =
        DependencyProperty.Register(nameof(ThemeId), typeof(ThemeId), typeof(ThemeBackdropControl),
            new PropertyMetadata(ThemeId.AetherWhiteGold, OnBackdropPropertyChanged));

    public static readonly DependencyProperty BackgroundModeProperty =
        DependencyProperty.Register(nameof(BackgroundMode), typeof(BackgroundMode), typeof(ThemeBackdropControl),
            new PropertyMetadata(BackgroundMode.Theme, OnBackdropPropertyChanged));

    public static readonly DependencyProperty DynamicHeroUrlProperty =
        DependencyProperty.Register(nameof(DynamicHeroUrl), typeof(string), typeof(ThemeBackdropControl),
            new PropertyMetadata(string.Empty, OnHeroUrlChanged));

    public static readonly DependencyProperty CustomImageUrlProperty =
        DependencyProperty.Register(nameof(CustomImageUrl), typeof(string), typeof(ThemeBackdropControl),
            new PropertyMetadata(string.Empty, OnBackdropPropertyChanged));

    public static readonly DependencyProperty CustomVideoUrlProperty =
        DependencyProperty.Register(nameof(CustomVideoUrl), typeof(string), typeof(ThemeBackdropControl),
            new PropertyMetadata(string.Empty, OnBackdropPropertyChanged));

    public static readonly DependencyProperty IsPausedProperty =
        DependencyProperty.Register(nameof(IsPaused), typeof(bool), typeof(ThemeBackdropControl),
            new PropertyMetadata(false, OnBackdropPropertyChanged));

    private sealed class ParticleNode
    {
        public Ellipse Shape { get; init; } = null!;
        public double X { get; set; }
        public double Y { get; set; }
        public double Vx { get; set; }
        public double Vy { get; set; }
        public double BaseAlpha { get; set; }
        public double Phase { get; set; }
    }

    private readonly List<ParticleNode> _particles = [];
    private readonly Random _rng = new();
    private readonly DispatcherTimer _particleTimer;
    private int _activeHeroSlot = 1;
    private string _lastHeroUrl = string.Empty;
    private string _lastVideoUrl = string.Empty;
    private SpriteVisual? _glowVisual;

    public ThemeId ThemeId
    {
        get => (ThemeId)GetValue(ThemeIdProperty);
        set => SetValue(ThemeIdProperty, value);
    }

    public BackgroundMode BackgroundMode
    {
        get => (BackgroundMode)GetValue(BackgroundModeProperty);
        set => SetValue(BackgroundModeProperty, value);
    }

    public string DynamicHeroUrl
    {
        get => (string)GetValue(DynamicHeroUrlProperty);
        set => SetValue(DynamicHeroUrlProperty, value);
    }

    public string CustomImageUrl
    {
        get => (string)GetValue(CustomImageUrlProperty);
        set => SetValue(CustomImageUrlProperty, value);
    }

    public string CustomVideoUrl
    {
        get => (string)GetValue(CustomVideoUrlProperty);
        set => SetValue(CustomVideoUrlProperty, value);
    }

    public bool IsPaused
    {
        get => (bool)GetValue(IsPausedProperty);
        set => SetValue(IsPausedProperty, value);
    }

    public ThemeBackdropControl()
    {
        InitializeComponent();
        _particleTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(33), // ~30Hz gentle particle drift (minimal CPU)
        };
        _particleTimer.Tick += OnParticleTick;

        Loaded += (_, _) =>
        {
            InitializeParticles();
            ApplyThemeVisuals();
            UpdateLayers();
        };
        Unloaded += (_, _) => _particleTimer.Stop();
        SizeChanged += (_, _) => ResizeGlowVisual();
    }

    private static void OnBackdropPropertyChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ThemeBackdropControl ctrl)
        {
            ctrl.ApplyThemeVisuals();
            ctrl.UpdateLayers();
        }
    }

    private static void OnHeroUrlChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ThemeBackdropControl ctrl)
        {
            ctrl.TriggerHeroCrossfade(e.NewValue as string ?? string.Empty);
        }
    }

    public void ApplyRightStickParallax(double stickX, double stickY)
    {
        if (BackgroundMode != BackgroundMode.DynamicGame || IsPaused) return;
        var visual = ElementCompositionPreview.GetElementVisual(DynamicHeroContainer);
        visual.CenterPoint = new Vector3((float)(ActualWidth / 2), (float)(ActualHeight / 2), 0f);
        visual.Offset = new Vector3((float)(-stickX * 10.0), (float)(-stickY * 8.0), 0f);
    }

    private void InitializeParticles()
    {
        if (_particles.Count > 0) return;
        var width = ActualWidth > 10 ? ActualWidth : 1920;
        var height = ActualHeight > 10 ? ActualHeight : 1080;

        for (var i = 0; i < 42; i++)
        {
            var radius = 1.6 + _rng.NextDouble() * 3.8;
            var shape = new Ellipse
            {
                Width = radius,
                Height = radius,
            };
            var node = new ParticleNode
            {
                Shape = shape,
                X = _rng.NextDouble() * width,
                Y = _rng.NextDouble() * height,
                Vx = (_rng.NextDouble() - 0.5) * 0.35,
                Vy = -0.22 - _rng.NextDouble() * 0.42,
                BaseAlpha = 0.16 + _rng.NextDouble() * 0.45,
                Phase = _rng.NextDouble() * Math.PI * 2,
            };
            Canvas.SetLeft(shape, node.X);
            Canvas.SetTop(shape, node.Y);
            AmbientCanvas.Children.Add(shape);
            _particles.Add(node);
        }
    }

    private void ApplyThemeVisuals()
    {
        var theme = ThemeCatalog.Get(ThemeId);
        RootGrid.Background = ColorUtils.BrushFromHex(theme.BgBaseHex);

        var hostVisual = ElementCompositionPreview.GetElementVisual(ThemeGlowHost);
        var compositor = hostVisual.Compositor;

        if (_glowVisual is null)
        {
            _glowVisual = compositor.CreateSpriteVisual();
            ElementCompositionPreview.SetElementChildVisual(ThemeGlowHost, _glowVisual);
        }

        ResizeGlowVisual();

        var radial = compositor.CreateRadialGradientBrush();
        radial.EllipseCenter = new Vector2(0.28f, 0.30f);
        radial.EllipseRadius = new Vector2(0.55f, 0.55f);
        radial.ColorStops.Add(compositor.CreateColorGradientStop(0f, ColorUtils.ParseHex(theme.AccentHex, 48)));
        radial.ColorStops.Add(compositor.CreateColorGradientStop(0.65f, ColorUtils.ParseHex(theme.SecondaryHex, 24)));
        radial.ColorStops.Add(compositor.CreateColorGradientStop(1f, Windows.UI.Color.FromArgb(0, 0, 0, 0)));
        _glowVisual.Brush = radial;

        var accentBrush = ColorUtils.BrushFromHex(theme.AccentHex);
        foreach (var p in _particles)
        {
            p.Shape.Fill = accentBrush;
        }
    }

    private void ResizeGlowVisual()
    {
        if (_glowVisual is null) return;
        _glowVisual.Size = new Vector2((float)Math.Max(ActualWidth, 1280), (float)Math.Max(ActualHeight, 720));
    }

    private void UpdateLayers()
    {
        var showDynamic = BackgroundMode == BackgroundMode.DynamicGame;
        var showImage = BackgroundMode == BackgroundMode.CustomImage && !string.IsNullOrWhiteSpace(CustomImageUrl);
        var showVideo = BackgroundMode == BackgroundMode.CustomVideo && !string.IsNullOrWhiteSpace(CustomVideoUrl);
        var showParticles = (BackgroundMode == BackgroundMode.Theme || showDynamic) && !IsPaused;

        DynamicHeroContainer.Visibility = showDynamic ? Visibility.Visible : Visibility.Collapsed;
        CustomImageLayer.Visibility = showImage ? Visibility.Visible : Visibility.Collapsed;
        CustomVideoLayer.Visibility = showVideo ? Visibility.Visible : Visibility.Collapsed;
        AmbientCanvas.Visibility = showParticles ? Visibility.Visible : Visibility.Collapsed;

        if (showImage && Uri.TryCreate(CustomImageUrl, UriKind.RelativeOrAbsolute, out var imgUri))
        {
            CustomImageLayer.Source = new BitmapImage(imgUri);
        }

        if (showVideo)
        {
            if (!string.Equals(_lastVideoUrl, CustomVideoUrl, StringComparison.Ordinal) &&
                Uri.TryCreate(CustomVideoUrl, UriKind.RelativeOrAbsolute, out var vidUri))
            {
                _lastVideoUrl = CustomVideoUrl;
                CustomVideoLayer.Source = MediaSource.CreateFromUri(vidUri);
                if (CustomVideoLayer.MediaPlayer is { } mp)
                {
                    mp.IsLoopingEnabled = true;
                    mp.IsMuted = true;
                }
            }

            if (CustomVideoLayer.MediaPlayer is { } player)
            {
                if (IsPaused) player.Pause();
                else player.Play();
            }
        }
        else if (CustomVideoLayer.MediaPlayer is { } player)
        {
            player.Pause();
        }

        if (showParticles)
        {
            if (!_particleTimer.IsEnabled) _particleTimer.Start();
        }
        else
        {
            _particleTimer.Stop();
        }
    }

    private void TriggerHeroCrossfade(string nextUrl)
    {
        if (BackgroundMode != BackgroundMode.DynamicGame) return;
        if (string.Equals(_lastHeroUrl, nextUrl, StringComparison.Ordinal)) return;
        _lastHeroUrl = nextUrl;

        var incomingIdx = _activeHeroSlot == 0 ? 1 : 0;
        var outgoingContainer = _activeHeroSlot == 0 ? HeroSlot0Container : HeroSlot1Container;
        var incomingContainer = incomingIdx == 0 ? HeroSlot0Container : HeroSlot1Container;
        var incomingImage = incomingIdx == 0 ? HeroSlot0Image : HeroSlot1Image;
        _activeHeroSlot = incomingIdx;

        if (string.IsNullOrWhiteSpace(nextUrl) || !Uri.TryCreate(nextUrl, UriKind.RelativeOrAbsolute, out var uri))
        {
            AnimateOpacity(outgoingContainer, 0f, 850);
            AnimateOpacity(incomingContainer, 0f, 850);
            return;
        }

        incomingImage.Source = new BitmapImage(uri);
        AnimateOpacity(outgoingContainer, 0f, 850);
        AnimateOpacity(incomingContainer, 1f, 850);

        if (!IsPaused)
        {
            AnimateKenBurns(incomingImage);
        }
    }

    private static void AnimateOpacity(UIElement target, float toOpacity, int durationMs)
    {
        var visual = ElementCompositionPreview.GetElementVisual(target);
        var compositor = visual.Compositor;
        var ease = compositor.CreateCubicBezierEasingFunction(new Vector2(0.22f, 1f), new Vector2(0.36f, 1f));
        var anim = compositor.CreateScalarKeyFrameAnimation();
        anim.InsertKeyFrame(1f, toOpacity, ease);
        anim.Duration = TimeSpan.FromMilliseconds(durationMs);
        visual.StartAnimation(nameof(Visual.Opacity), anim);
    }

    private void AnimateKenBurns(UIElement imageElement)
    {
        var visual = ElementCompositionPreview.GetElementVisual(imageElement);
        var compositor = visual.Compositor;
        visual.CenterPoint = new Vector3((float)(ActualWidth / 2), (float)(ActualHeight / 2), 0f);
        var ease = compositor.CreateCubicBezierEasingFunction(new Vector2(0.16f, 1f), new Vector2(0.3f, 1f));
        var anim = compositor.CreateVector3KeyFrameAnimation();
        anim.InsertKeyFrame(0f, new Vector3(1.035f, 1.035f, 1f));
        anim.InsertKeyFrame(1f, new Vector3(1f, 1f, 1f), ease);
        anim.Duration = TimeSpan.FromMilliseconds(1600);
        visual.StartAnimation(nameof(Visual.Scale), anim);
    }

    private void OnParticleTick(object? sender, object e)
    {
        if (IsPaused) return;
        var width = ActualWidth > 10 ? ActualWidth : 1920;
        var height = ActualHeight > 10 ? ActualHeight : 1080;

        foreach (var p in _particles)
        {
            p.X += p.Vx;
            p.Y += p.Vy;
            p.Phase += 0.03;

            if (p.Y < -12)
            {
                p.Y = height + 12;
                p.X = _rng.NextDouble() * width;
            }

            if (p.X < -12) p.X = width + 12;
            if (p.X > width + 12) p.X = -12;

            var twinkle = 0.55 + Math.Sin(p.Phase) * 0.45;
            p.Shape.Opacity = p.BaseAlpha * twinkle;
            Canvas.SetLeft(p.Shape, p.X);
            Canvas.SetTop(p.Shape, p.Y);
        }
    }
}
