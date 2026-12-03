using System;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Forms;
using ExileCore;

namespace TwoPlus;

public sealed class TwoPlus : BaseSettingsPlugin<TwoPlusSettings>
{
    private LoopbackBridge? _bridge;
    private bool _nextWasDown;
    private bool _refreshWasDown;

    public override bool Initialise()
    {
        if (string.IsNullOrWhiteSpace(Settings.PairingToken.Value))
            Settings.PairingToken.Value = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

        try
        {
            _bridge = new LoopbackBridge();
            return true;
        }
        catch (HttpListenerException exception)
        {
            LogError($"TwoPlus: could not listen on 127.0.0.1:48735 ({exception.Message})");
            return false;
        }
    }

    public override void Render()
    {
        if (_bridge is null)
            return;

        _bridge.Token = Settings.PairingToken.Value;
        var nextDown = IsDown(Settings.NextSeller.Value);
        var refreshDown = IsDown(Settings.RefreshSearch.Value);
        var gameWindow = GameController.Window.Process.MainWindowHandle;
        if (gameWindow != IntPtr.Zero && GetForegroundWindow() == gameWindow)
        {
            if (refreshDown && !_refreshWasDown)
                _bridge.Publish("refreshSearch");
            else if (nextDown && !_nextWasDown && !refreshDown)
                _bridge.Publish("nextSeller");
        }

        _nextWasDown = nextDown;
        _refreshWasDown = refreshDown;
    }

    public override void OnClose()
    {
        _bridge?.Dispose();
        _bridge = null;
        base.OnClose();
    }

    private static bool IsDown(Keys key) => key != Keys.None && Input.IsKeyDown(key);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
}
