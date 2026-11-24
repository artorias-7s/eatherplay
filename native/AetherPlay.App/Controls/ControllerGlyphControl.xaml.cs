using AetherPlay.App.Helpers;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Windows.UI;

namespace AetherPlay.App.Controls;

public sealed partial class ControllerGlyphControl : UserControl
{
    public static readonly DependencyProperty ButtonKeyProperty =
        DependencyProperty.Register(nameof(ButtonKey), typeof(string), typeof(ControllerGlyphControl),
            new PropertyMetadata("confirm", OnAppearanceChanged));

    public static readonly DependencyProperty PromptLayoutProperty =
        DependencyProperty.Register(nameof(PromptLayout), typeof(PromptLayout), typeof(ControllerGlyphControl),
            new PropertyMetadata(PromptLayout.Xbox, OnAppearanceChanged));

    public string ButtonKey
    {
        get => (string)GetValue(ButtonKeyProperty);
        set => SetValue(ButtonKeyProperty, value);
    }

    public PromptLayout PromptLayout
    {
        get => (PromptLayout)GetValue(PromptLayoutProperty);
        set => SetValue(PromptLayoutProperty, value);
    }

    public ControllerGlyphControl()
    {
        InitializeComponent();
        UpdateGlyph();
    }

    private static void OnAppearanceChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ControllerGlyphControl ctrl)
        {
            ctrl.UpdateGlyph();
        }
    }

    private void UpdateGlyph()
    {
        var key = (ButtonKey ?? "confirm").ToLowerInvariant();
        var isSymbols = PromptLayout == PromptLayout.Symbols;

        (string label, string bgHex, string fgHex) = (key, isSymbols) switch
        {
            ("confirm", false) => ("A", "#166534", "#BBF7D0"),
            ("confirm", true) => ("✕", "#1E3A8A", "#BFDBFE"),
            ("back", false) => ("B", "#991B1B", "#FECACA"),
            ("back", true) => ("○", "#9A3412", "#FED7AA"),
            ("x", false) => ("X", "#1D4ED8", "#DBEAFE"),
            ("x", true) => ("□", "#86198F", "#F5D0FE"),
            ("y", false) => ("Y", "#A16207", "#FEF08A"),
            ("y", true) => ("△", "#115E59", "#99F6E4"),
            ("lb", false) => ("LB", "#334155", "#F8FAFC"),
            ("lb", true) => ("L1", "#334155", "#F8FAFC"),
            ("rb", false) => ("RB", "#334155", "#F8FAFC"),
            ("rb", true) => ("R1", "#334155", "#F8FAFC"),
            ("lt", false) => ("LT", "#334155", "#F8FAFC"),
            ("lt", true) => ("L2", "#334155", "#F8FAFC"),
            ("rt", false) => ("RT", "#334155", "#F8FAFC"),
            ("rt", true) => ("R2", "#334155", "#F8FAFC"),
            ("start", false) => ("MENU", "#1E293B", "#E2E8F0"),
            ("start", true) => ("OPT", "#1E293B", "#E2E8F0"),
            ("select", false) => ("VIEW", "#1E293B", "#E2E8F0"),
            ("select", true) => ("SHARE", "#1E293B", "#E2E8F0"),
            ("guide", false) => ("GUIDE", "#0F172A", "#93C5FD"),
            ("guide", true) => ("PS", "#0F172A", "#93C5FD"),
            ("dpad", _) => ("D-PAD", "#1E293B", "#F8FAFC"),
            _ => (key.ToUpperInvariant(), "#334155", "#F8FAFC"),
        };

        GlyphText.Text = label;
        GlyphText.Foreground = ColorUtils.BrushFromHex(fgHex);
        GlyphPill.Background = ColorUtils.BrushFromHex(bgHex, 210);
        GlyphPill.BorderBrush = ColorUtils.BrushFromHex(fgHex, 110);
    }
}
