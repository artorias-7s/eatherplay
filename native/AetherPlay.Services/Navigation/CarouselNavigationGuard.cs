namespace AetherPlay.Services.Navigation;

/// <summary>
/// Enforces bounded index navigation across game carousels and menus so attempts to step
/// before index 0 or past Count - 1 strictly return false without emitting haptic feedback.
/// </summary>
public sealed class CarouselNavigationGuard
{
    public int ItemCount { get; private set; }
    public int SelectedIndex { get; private set; } = -1;

    public void UpdateCount(int count, int? preferredIndex = null)
    {
        ItemCount = Math.Max(0, count);
        if (ItemCount == 0)
        {
            SelectedIndex = -1;
            return;
        }

        var target = preferredIndex ?? SelectedIndex;
        if (target < 0) target = 0;
        SelectedIndex = Math.Clamp(target, 0, ItemCount - 1);
    }

    public bool TrySelectIndex(int targetIndex)
    {
        if (ItemCount <= 0) return false;
        var clamped = Math.Clamp(targetIndex, 0, ItemCount - 1);
        if (clamped == SelectedIndex)
        {
            return false;
        }

        SelectedIndex = clamped;
        return true;
    }

    public bool TryMovePrevious()
    {
        if (ItemCount <= 0 || SelectedIndex <= 0)
        {
            return false;
        }

        SelectedIndex--;
        return true;
    }

    public bool TryMoveNext()
    {
        if (ItemCount <= 0 || SelectedIndex >= ItemCount - 1)
        {
            return false;
        }

        SelectedIndex++;
        return true;
    }
}
