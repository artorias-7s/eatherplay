using System.Collections.ObjectModel;
using AetherPlay.Core.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace AetherPlay.App.Controls;

public sealed partial class NotificationHostControl : UserControl
{
    public ObservableCollection<LauncherNotification> Items { get; } = [];

    public NotificationHostControl()
    {
        InitializeComponent();
        NotificationsList.ItemsSource = Items;
    }

    public void Push(string title, string body, string kind)
    {
        var item = new LauncherNotification(
            $"notif-{Guid.NewGuid():N}",
            title,
            body,
            kind,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        Items.Insert(0, item);
        while (Items.Count > 4)
        {
            Items.RemoveAt(Items.Count - 1);
        }

        _ = AutoDismissAsync(item.Id);
    }

    private async Task AutoDismissAsync(string id)
    {
        await Task.Delay(4200);
        DispatcherQueue.TryEnqueue(() =>
        {
            var match = Items.FirstOrDefault(x => x.Id == id);
            if (match is not null) Items.Remove(match);
        });
    }

    private void OnDismissClicked(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string id })
        {
            var match = Items.FirstOrDefault(x => x.Id == id);
            if (match is not null) Items.Remove(match);
        }
    }
}
