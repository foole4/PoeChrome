using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

namespace TwoPlus;

internal sealed class LoopbackBridge : IDisposable
{
    private const string Address = "127.0.0.1:48735";
    private const int EventLimit = 64;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly HttpListener _listener = new();
    private readonly object _gate = new();
    private readonly string _session = Guid.NewGuid().ToString("N");
    private readonly Queue<BridgeEvent> _events = new();
    private long _sequence;

    public volatile string? Token;

    public LoopbackBridge()
    {
        _listener.Prefixes.Add($"http://{Address}/");
        try
        {
            _listener.Start();
        }
        catch
        {
            _listener.Close();
            throw;
        }

        _ = ServeAsync();
    }

    public void Publish(string command)
    {
        lock (_gate)
        {
            _events.Enqueue(new BridgeEvent(++_sequence, command));
            if (_events.Count > EventLimit)
                _events.Dequeue();
        }
    }

    private async Task ServeAsync()
    {
        while (true)
        {
            HttpListenerContext context;
            try
            {
                context = await _listener.GetContextAsync().ConfigureAwait(false);
            }
            catch (ObjectDisposedException)
            {
                return;
            }
            catch (HttpListenerException) when (!_listener.IsListening)
            {
                return;
            }

            try
            {
                await ReplyAsync(context).ConfigureAwait(false);
            }
            catch (System.IO.IOException)
            {
                // The browser closed the request.
            }
            catch (HttpListenerException)
            {
                // The request or listener was closed before the reply completed.
            }
            catch (ObjectDisposedException)
            {
                return;
            }
            finally
            {
                context.Response.Close();
            }
        }
    }

    private async Task ReplyAsync(HttpListenerContext context)
    {
        var request = context.Request;
        var response = context.Response;
        response.Headers["Cache-Control"] = "no-store";
        if (request.RemoteEndPoint is null || !IPAddress.IsLoopback(request.RemoteEndPoint.Address) ||
            request.HttpMethod != "GET" || request.Headers["Host"] != Address ||
            request.Url?.AbsolutePath != "/v1/events")
        {
            response.StatusCode = 404;
            return;
        }

        var token = Token;
        var suppliedToken = request.Headers["X-TwoPlus-Token"];
        if (string.IsNullOrEmpty(token) || suppliedToken is null ||
            !CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(token), Encoding.UTF8.GetBytes(suppliedToken)))
        {
            response.StatusCode = 401;
            return;
        }

        BridgeResponse snapshot;
        lock (_gate)
        {
            var validCursor = long.TryParse(request.QueryString["after"], out var after) &&
                request.QueryString["session"] == _session &&
                after >= _sequence - _events.Count && after <= _sequence;

            // A new or stale client starts at the current position without replaying hotkeys.
            var events = validCursor
                ? _events.Where(item => item.Sequence > after).ToArray()
                : Array.Empty<BridgeEvent>();
            snapshot = new BridgeResponse(_session, _sequence, events);
        }

        var body = JsonSerializer.SerializeToUtf8Bytes(snapshot, JsonOptions);
        response.ContentType = "application/json";
        response.ContentLength64 = body.Length;
        await response.OutputStream.WriteAsync(body.AsMemory()).ConfigureAwait(false);
    }

    public void Dispose() => _listener.Close();

    private sealed record BridgeEvent(long Sequence, string Command);
    private sealed record BridgeResponse(string Session, long Cursor, BridgeEvent[] Events);
}
