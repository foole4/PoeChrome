using System.Windows.Forms;
using ExileCore.Shared.Attributes;
using ExileCore.Shared.Interfaces;
using ExileCore.Shared.Nodes;

namespace TwoPlus;

public sealed class TwoPlusSettings : ISettings
{
    public ToggleNode Enable { get; set; } = new(true);

    [Menu("Next seller")]
    public HotkeyNode NextSeller { get; set; } = new(Keys.F8);

    [Menu("Refresh trade search")]
    public HotkeyNode RefreshSearch { get; set; } = new(Keys.F10);

    [Menu("Browser pairing token")]
    public TextNode PairingToken { get; set; } = new("");
}
