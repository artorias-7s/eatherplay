using System.Numerics;
using AetherPlay.Core.Models;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Input;

namespace AetherPlay.App.Controls;

public sealed partial class LauncherStageControl : UserControl
{
    private const double CardWidth = 244.0;
    private const double CardSpacing = 34.0;
    private const double Stride = CardWidth + CardSpacing;

    private readonly List<GameCardControl> _cards = [];
    private IReadOnlyList<ExeGame> _games = Array.Empty<ExeGame>();
    private int _selectedIndex;
    private ThemeId _themeId = ThemeId.AetherWhiteGold;
    private bool _gameRunning;
    private long _lastWheelMs;

    public event EventHandler<int>? SelectIndexRequested;
    public event EventHandler? LaunchSelectedRequested;
    public event EventHandler<int>? StepRequested;

    public LauncherStageControl()
    {
        InitializeComponent();
        SizeChanged += (_, _) => RecenterTrack(animate: false);
    }

    public void SetState(IReadOnlyList<ExeGame> games, int selectedIndex, ThemeId themeId, bool gameRunning)
    {
        var listChanged = _games.Count != games.Count ||
                          !_games.Select(g => g.Id).SequenceEqual(games.Select(g => g.Id)) ||
                          !_games.Select(g => g.CoverUrl).SequenceEqual(games.Select(g => g.CoverUrl));

        _games = games;
        _selectedIndex = Math.Clamp(selectedIndex, 0, Math.Max(0, games.Count - 1));
        _themeId = themeId;
        _gameRunning = gameRunning;

        if (listChanged)
        {
            RebuildCards();
        }
        else
        {
            SyncCardProperties();
        }

        RecenterTrack(animate: true);
    }

    public void ApplyRightStickTilt(double nx, double ny)
    {
        if (_selectedIndex >= 0 && _selectedIndex < _cards.Count)
        {
            _cards[_selectedIndex].ApplyNormalizedTilt(nx, ny);
        }
    }

    private void RebuildCards()
    {
        CarouselTrack.Children.Clear();
        _cards.Clear();

        for (var i = 0; i < _games.Count; i++)
        {
            var idx = i;
            var card = new GameCardControl
            {
                Game = _games[i],
                ThemeId = _themeId,
                IsSelected = i == _selectedIndex,
                GameRunning = _gameRunning,
            };
            card.CardSelected += (_, _) => SelectIndexRequested?.Invoke(this, idx);
            card.CardLaunched += (_, _) => LaunchSelectedRequested?.Invoke(this, EventArgs.Empty);

            _cards.Add(card);
            CarouselTrack.Children.Add(card);
        }
    }

    private void SyncCardProperties()
    {
        for (var i = 0; i < _cards.Count; i++)
        {
            _cards[i].ThemeId = _themeId;
            _cards[i].GameRunning = _gameRunning;
            _cards[i].IsSelected = i == _selectedIndex;
        }
    }

    private void RecenterTrack(bool animate)
    {
        if (_games.Count == 0 || ActualWidth <= 0) return;

        var selectedCenterX = (_selectedIndex * Stride) + (CardWidth / 2.0);
        var targetOffsetX = (float)((ActualWidth / 2.0) - selectedCenterX);

        var visual = ElementCompositionPreview.GetElementVisual(CarouselTrack);
        if (!animate)
        {
            visual.Offset = new Vector3(targetOffsetX, 0f, 0f);
            return;
        }

        var c = visual.Compositor;
        var ease = c.CreateCubicBezierEasingFunction(new Vector2(0.16f, 1f), new Vector2(0.3f, 1f));
        var anim = c.CreateVector3KeyFrameAnimation();
        anim.InsertKeyFrame(1f, new Vector3(targetOffsetX, 0f, 0f), ease);
        anim.Duration = TimeSpan.FromMilliseconds(380);
        visual.StartAnimation(nameof(Visual.Offset), anim);
    }

    private void OnPointerWheelChanged(object sender, PointerRoutedEventArgs e)
    {
        if (_games.Count <= 1) return;
        var now = Environment.TickCount64;
        if (now - _lastWheelMs < 95) return;

        var delta = e.GetCurrentPoint(this).Properties.MouseWheelDelta;
        if (delta == 0) return;

        _lastWheelMs = now;
        StepRequested?.Invoke(this, delta < 0 ? 1 : -1);
    }
}
