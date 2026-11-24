using System.Numerics;
using AetherPlay.App.Helpers;
using AetherPlay.Core.Models;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.Media;

namespace AetherPlay.App.Controls;

[ContentProperty(Name = nameof(ChildContent))]
public sealed partial class ProfileEffectControl : UserControl
{
    public static readonly DependencyProperty EffectIdProperty =
        DependencyProperty.Register(nameof(EffectId), typeof(ProfileEffectId), typeof(ProfileEffectControl),
            new PropertyMetadata(ProfileEffectId.None, OnEffectChanged));

    public static readonly DependencyProperty IsPausedProperty =
        DependencyProperty.Register(nameof(IsPaused), typeof(bool), typeof(ProfileEffectControl),
            new PropertyMetadata(false, OnEffectChanged));

    public static readonly DependencyProperty ChildContentProperty =
        DependencyProperty.Register(nameof(ChildContent), typeof(object), typeof(ProfileEffectControl),
            new PropertyMetadata(null, OnChildChanged));

    private ScalarKeyFrameAnimation? _spinAnim;
    private Vector3KeyFrameAnimation? _breatheScaleAnim;
    private ScalarKeyFrameAnimation? _breatheOpacityAnim;

    public ProfileEffectId EffectId
    {
        get => (ProfileEffectId)GetValue(EffectIdProperty);
        set => SetValue(EffectIdProperty, value);
    }

    public bool IsPaused
    {
        get => (bool)GetValue(IsPausedProperty);
        set => SetValue(IsPausedProperty, value);
    }

    public object? ChildContent
    {
        get => GetValue(ChildContentProperty);
        set => SetValue(ChildContentProperty, value);
    }

    public ProfileEffectControl()
    {
        InitializeComponent();
        Loaded += (_, _) => ApplyVisualState();
        SizeChanged += (_, _) => SyncCenterPoints();
    }

    private static void OnEffectChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ProfileEffectControl ctrl)
        {
            ctrl.ApplyVisualState();
        }
    }

    private static void OnChildChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ProfileEffectControl ctrl)
        {
            ctrl.InnerContent.Content = e.NewValue;
        }
    }

    private void SyncCenterPoints()
    {
        var orbitVisual = ElementCompositionPreview.GetElementVisual(OrbitRing);
        orbitVisual.CenterPoint = new Vector3((float)(ActualWidth / 2), (float)(ActualHeight / 2), 0f);

        var auraVisual = ElementCompositionPreview.GetElementVisual(AuraEllipse);
        auraVisual.CenterPoint = new Vector3((float)(ActualWidth / 2), (float)(ActualHeight / 2), 0f);
    }

    private void ApplyVisualState()
    {
        var meta = ProfileEffectCatalog.Get(EffectId);
        var active = meta.Id != ProfileEffectId.None;

        OrbitRing.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
        AuraEllipse.Visibility = active ? Visibility.Visible : Visibility.Collapsed;

        var orbitVisual = ElementCompositionPreview.GetElementVisual(OrbitRing);
        var auraVisual = ElementCompositionPreview.GetElementVisual(AuraEllipse);

        if (!active)
        {
            orbitVisual.StopAnimation(nameof(Visual.RotationAngleInDegrees));
            auraVisual.StopAnimation(nameof(Visual.Scale));
            auraVisual.StopAnimation(nameof(Visual.Opacity));
            return;
        }

        var ringBrush = new LinearGradientBrush
        {
            StartPoint = new Windows.Foundation.Point(0, 0),
            EndPoint = new Windows.Foundation.Point(1, 1),
        };
        ringBrush.GradientStops.Add(new GradientStop { Color = ColorUtils.ParseHex(meta.PrimaryHex), Offset = 0.0 });
        ringBrush.GradientStops.Add(new GradientStop { Color = ColorUtils.ParseHex(meta.SecondaryHex), Offset = 0.5 });
        ringBrush.GradientStops.Add(new GradientStop { Color = ColorUtils.ParseHex(meta.TertiaryHex), Offset = 1.0 });
        OrbitRing.Stroke = ringBrush;

        AuraEllipse.Stroke = ColorUtils.BrushFromHex(meta.PrimaryHex, 145);

        SyncCenterPoints();

        if (IsPaused)
        {
            orbitVisual.StopAnimation(nameof(Visual.RotationAngleInDegrees));
            auraVisual.StopAnimation(nameof(Visual.Scale));
            auraVisual.StopAnimation(nameof(Visual.Opacity));
            return;
        }

        var compositor = orbitVisual.Compositor;

        // 5.5s continuous orbital spin matching .aether-effect-ring
        _spinAnim ??= BuildSpinAnimation(compositor);
        orbitVisual.StartAnimation(nameof(Visual.RotationAngleInDegrees), _spinAnim);

        // 3.2s breathing aura pulse matching .aether-effect-aura
        _breatheScaleAnim ??= BuildBreatheScaleAnimation(compositor);
        _breatheOpacityAnim ??= BuildBreatheOpacityAnimation(compositor);
        auraVisual.StartAnimation(nameof(Visual.Scale), _breatheScaleAnim);
        auraVisual.StartAnimation(nameof(Visual.Opacity), _breatheOpacityAnim);
    }

    private static ScalarKeyFrameAnimation BuildSpinAnimation(Compositor c)
    {
        var anim = c.CreateScalarKeyFrameAnimation();
        anim.InsertKeyFrame(0f, 0f);
        anim.InsertKeyFrame(1f, 360f, c.CreateLinearEasingFunction());
        anim.Duration = TimeSpan.FromSeconds(5.5);
        anim.IterationBehavior = AnimationIterationBehavior.Forever;
        return anim;
    }

    private static Vector3KeyFrameAnimation BuildBreatheScaleAnimation(Compositor c)
    {
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.42f, 0f), new Vector2(0.58f, 1f));
        var anim = c.CreateVector3KeyFrameAnimation();
        anim.InsertKeyFrame(0f, new Vector3(0.98f, 0.98f, 1f), ease);
        anim.InsertKeyFrame(0.5f, new Vector3(1.06f, 1.06f, 1f), ease);
        anim.InsertKeyFrame(1f, new Vector3(0.98f, 0.98f, 1f), ease);
        anim.Duration = TimeSpan.FromSeconds(3.2);
        anim.IterationBehavior = AnimationIterationBehavior.Forever;
        return anim;
    }

    private static ScalarKeyFrameAnimation BuildBreatheOpacityAnimation(Compositor c)
    {
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.42f, 0f), new Vector2(0.58f, 1f));
        var anim = c.CreateScalarKeyFrameAnimation();
        anim.InsertKeyFrame(0f, 0.48f, ease);
        anim.InsertKeyFrame(0.5f, 0.85f, ease);
        anim.InsertKeyFrame(1f, 0.48f, ease);
        anim.Duration = TimeSpan.FromSeconds(3.2);
        anim.IterationBehavior = AnimationIterationBehavior.Forever;
        return anim;
    }
}
