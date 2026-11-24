using Microsoft.UI.Dispatching;

namespace AetherPlay.App.Services;

/// <summary>
/// Marshals background thread events (Controller polling thread, WASAPI audio thread, process exit monitors)
/// safely onto the WinUI 3 DispatcherQueue before mutating bound ViewModel state.
/// </summary>
public sealed class UiDispatcher
{
    private DispatcherQueue? _queue;

    public void Attach(DispatcherQueue queue) => _queue = queue;

    public void Run(Action action)
    {
        var q = _queue;
        if (q is null || q.HasThreadAccess)
        {
            action();
            return;
        }

        q.TryEnqueue(() => action());
    }
}
