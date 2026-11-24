using AetherPlay.App.Helpers;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Controls;

public sealed record PromptHintItem(string Button, string Label, PromptLayout Layout);

public sealed partial class ControllerPromptBarControl : UserControl
{
    public static readonly DependencyProperty IsControllerConnectedProperty =
        DependencyProperty.Register(nameof(IsControllerConnected), typeof(bool), typeof(ControllerPromptBarControl),
            new PropertyMetadata(false, OnStateChanged));

    public static readonly DependencyProperty ControllerNameProperty =
        DependencyProperty.Register(nameof(ControllerName), typeof(string), typeof(ControllerPromptBarControl),
            new PropertyMetadata(string.Empty, OnStateChanged));

    public static readonly DependencyProperty PromptLayoutProperty =
        DependencyProperty.Register(nameof(PromptLayout), typeof(PromptLayout), typeof(ControllerPromptBarControl),
            new PropertyMetadata(PromptLayout.Xbox, OnStateChanged));

    public static readonly DependencyProperty ActiveScopeProperty =
        DependencyProperty.Register(nameof(ActiveScope), typeof(string), typeof(ControllerPromptBarControl),
            new PropertyMetadata("launcher", OnStateChanged));

    public static readonly DependencyProperty HasSelectedGameProperty =
        DependencyProperty.Register(nameof(HasSelectedGame), typeof(bool), typeof(ControllerPromptBarControl),
            new PropertyMetadata(false, OnStateChanged));

    public static readonly DependencyProperty GameRunningProperty =
        DependencyProperty.Register(nameof(GameRunning), typeof(bool), typeof(ControllerPromptBarControl),
            new PropertyMetadata(false, OnStateChanged));

    public bool IsControllerConnected
    {
        get => (bool)GetValue(IsControllerConnectedProperty);
        set => SetValue(IsControllerConnectedProperty, value);
    }

    public string ControllerName
    {
        get => (string)GetValue(ControllerNameProperty);
        set => SetValue(ControllerNameProperty, value);
    }

    public PromptLayout PromptLayout
    {
        get => (PromptLayout)GetValue(PromptLayoutProperty);
        set => SetValue(PromptLayoutProperty, value);
    }

    public string ActiveScope
    {
        get => (string)GetValue(ActiveScopeProperty);
        set => SetValue(ActiveScopeProperty, value);
    }

    public bool HasSelectedGame
    {
        get => (bool)GetValue(HasSelectedGameProperty);
        set => SetValue(HasSelectedGameProperty, value);
    }

    public bool GameRunning
    {
        get => (bool)GetValue(GameRunningProperty);
        set => SetValue(GameRunningProperty, value);
    }

    public ControllerPromptBarControl()
    {
        InitializeComponent();
        Refresh();
    }

    private static void OnStateChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is ControllerPromptBarControl bar)
        {
            bar.Refresh();
        }
    }

    private void Refresh()
    {
        StatusDot.Fill = ColorUtils.BrushFromHex(IsControllerConnected ? "#34D399" : "#64748B");
        StatusLabel.Text = IsControllerConnected
            ? (string.IsNullOrWhiteSpace(ControllerName) ? "Wireless Controller Active" : ControllerName)
            : "Keyboard & Controller Ready";

        var layout = PromptLayout;
        var hints = ActiveScope switch
        {
            "settings" => new[]
            {
                new PromptHintItem("dpad", "Navigate", layout),
                new PromptHintItem("lb", "Prev Category", layout),
                new PromptHintItem("rb", "Next Category", layout),
                new PromptHintItem("confirm", "Toggle / Edit", layout),
                new PromptHintItem("back", "Close", layout),
            },
            "friends" => new[]
            {
                new PromptHintItem("lb", "Prev Tab", layout),
                new PromptHintItem("rb", "Next Tab", layout),
                new PromptHintItem("y", "View Profile", layout),
                new PromptHintItem("confirm", "Open / Chat", layout),
                new PromptHintItem("back", "Close", layout),
            },
            "profile" => new[]
            {
                new PromptHintItem("lb", "Prev Tab", layout),
                new PromptHintItem("rb", "Next Tab", layout),
                new PromptHintItem("start", "Settings", layout),
                new PromptHintItem("select", "Friends", layout),
                new PromptHintItem("back", "Close", layout),
            },
            "overlay" => new[]
            {
                new PromptHintItem("lb", "Prev Module", layout),
                new PromptHintItem("rb", "Next Module", layout),
                new PromptHintItem("confirm", "Select", layout),
                new PromptHintItem("back", "Close Control Center", layout),
            },
            _ => BuildLauncherHints(layout),
        };

        HintsItems.ItemsSource = hints;
    }

    private PromptHintItem[] BuildLauncherHints(PromptLayout layout)
    {
        var list = new List<PromptHintItem>
        {
            new("confirm", HasSelectedGame ? "Play" : "Select", layout),
            new("x", "Search / Add", layout),
            new("select", "Friends", layout),
            new("start", "Settings", layout),
            new("rt", "Profile", layout),
        };
        if (GameRunning)
        {
            list.Add(new("guide", "Overlay", layout));
        }

        return [.. list];
    }
}
