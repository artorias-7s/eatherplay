using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AetherPlay.Core.Models;
using AetherPlay.Infrastructure.Configuration;
using AetherPlay.Services.Abstractions;
using Microsoft.Extensions.Logging;
using NAudio.Codecs;
using NAudio.Wave;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace AetherPlay.Infrastructure.Windows;

/// <summary>
/// Native Windows P2P WebRTC Voice Party & Screen Share service powered by SIPSorcery + NAudio +
/// Supabase Realtime Broadcast signaling (no Electron WebRTC dependency).
/// </summary>
public sealed class SipSorceryVoicePartyService : IVoicePartyService
{
    private static readonly List<RTCIceServer> IceServers =
    [
        new() { urls = "stun:stun.l.google.com:19302" },
        new() { urls = "stun:stun1.l.google.com:19302" },
        new() { urls = "stun:stun.cloudflare.com:3478" },
    ];

    private readonly AetherPlayOptions _options;
    private readonly ISupabaseCloudService _cloud;
    private readonly ILogger<SipSorceryVoicePartyService> _logger;
    private readonly ConcurrentDictionary<string, RTCPeerConnection> _peers = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, VoicePeerState> _peerStates = new(StringComparer.Ordinal);

    private ClientWebSocket? _signalWs;
    private CancellationTokenSource? _signalCts;
    private WaveInEvent? _micCapture;
    private WaveOutEvent? _speakerOut;
    private BufferedWaveProvider? _playbackBuffer;
    private UserProfile? _selfProfile;
    private int _refCounter;

    public VoiceEngineSnapshot Snapshot { get; private set; } = new();
    public event EventHandler<VoiceEngineSnapshot>? SnapshotChanged;

    public SipSorceryVoicePartyService(
        AetherPlayOptions options,
        ISupabaseCloudService cloud,
        ILogger<SipSorceryVoicePartyService> logger)
    {
        _options = options;
        _cloud = cloud;
        _logger = logger;
    }

    public async Task JoinRoomAsync(
        UserProfile selfProfile,
        string roomId,
        string roomLabel,
        string mode = "direct",
        CancellationToken cancellationToken = default)
    {
        await LeaveRoomAsync();
        _selfProfile = selfProfile;

        Publish(new VoiceEngineSnapshot
        {
            Status = "connecting",
            RoomId = roomId,
            RoomLabel = roomLabel,
            Mode = mode,
        });

        try
        {
            StartAudioHardware();
            await ConnectSignalingAsync(roomId, cancellationToken);

            Publish(Snapshot with
            {
                Status = "connected",
                Error = null,
            });

            await BroadcastPeerSignalAsync("peer-hello", new JsonObject
            {
                ["userId"] = selfProfile.Id,
                ["username"] = selfProfile.Username,
                ["tagCode"] = selfProfile.TagCode,
                ["avatarUrl"] = selfProfile.AvatarUrl,
                ["accentColor"] = selfProfile.AccentColor,
            }, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to join voice room {RoomId}", roomId);
            await LeaveRoomAsync();
            Publish(Snapshot with
            {
                Status = "idle",
                Error = ex.Message,
            });
        }
    }

    public async Task LeaveRoomAsync()
    {
        _signalCts?.Cancel();
        _signalCts?.Dispose();
        _signalCts = null;

        if (_signalWs is not null)
        {
            try
            {
                if (_signalWs.State == WebSocketState.Open)
                {
                    await _signalWs.CloseAsync(WebSocketCloseStatus.NormalClosure, "leave", CancellationToken.None);
                }
            }
            catch
            {
                // Ignore WebSocket shutdown errors
            }

            _signalWs.Dispose();
            _signalWs = null;
        }

        foreach (var (_, pc) in _peers)
        {
            try
            {
                pc.Close("left room");
                pc.Dispose();
            }
            catch
            {
                // Ignore peer disposal errors
            }
        }

        _peers.Clear();
        _peerStates.Clear();
        StopAudioHardware();

        Publish(new VoiceEngineSnapshot
        {
            Status = "idle",
            RoomId = null,
            RoomLabel = string.Empty,
            Peers = [],
        });
    }

    public void ToggleMute()
    {
        Publish(Snapshot with { Muted = !Snapshot.Muted });
    }

    public void ToggleDeafen()
    {
        var next = !Snapshot.Deafened;
        Publish(Snapshot with { Deafened = next, Muted = next || Snapshot.Muted });
    }

    public Task StartScreenShareAsync(string? sourceName = null, CancellationToken cancellationToken = default)
    {
        var supported = WindowsScreenCaptureService.IsWinRtGraphicsCaptureSupported();
        if (!supported)
        {
            Publish(Snapshot with { Error = "Windows.Graphics.Capture is unsupported on this OS build." });
            return Task.CompletedTask;
        }

        Publish(Snapshot with
        {
            IsSharingScreen = true,
            SharingSourceName = string.IsNullOrWhiteSpace(sourceName) ? "Primary Display (720p60)" : sourceName,
        });

        return BroadcastPeerSignalAsync("peer-state", new JsonObject
        {
            ["userId"] = _selfProfile?.Id ?? string.Empty,
            ["screenSharing"] = true,
            ["screenSourceName"] = Snapshot.SharingSourceName,
        }, cancellationToken);
    }

    public Task StopScreenShareAsync()
    {
        Publish(Snapshot with
        {
            IsSharingScreen = false,
            SharingSourceName = null,
        });

        return BroadcastPeerSignalAsync("peer-state", new JsonObject
        {
            ["userId"] = _selfProfile?.Id ?? string.Empty,
            ["screenSharing"] = false,
            ["screenSourceName"] = null,
        }, CancellationToken.None);
    }

    public void Dispose()
    {
        _ = LeaveRoomAsync();
    }

    private void StartAudioHardware()
    {
        try
        {
            var waveFormat = new WaveFormat(8000, 16, 1);
            _playbackBuffer = new BufferedWaveProvider(waveFormat)
            {
                DiscardOnBufferOverflow = true,
                BufferDuration = TimeSpan.FromMilliseconds(400),
            };
            _speakerOut = new WaveOutEvent { DesiredLatency = 60 };
            _speakerOut.Init(_playbackBuffer);
            _speakerOut.Play();

            _micCapture = new WaveInEvent
            {
                WaveFormat = waveFormat,
                BufferMilliseconds = 20,
            };
            _micCapture.DataAvailable += OnMicAudioAvailable;
            _micCapture.StartRecording();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Voice audio capture device initialization fell back to listen-only");
        }
    }

    private void StopAudioHardware()
    {
        if (_micCapture is not null)
        {
            _micCapture.DataAvailable -= OnMicAudioAvailable;
            try
            {
                _micCapture.StopRecording();
            }
            catch
            {
                // Ignore
            }

            _micCapture.Dispose();
            _micCapture = null;
        }

        if (_speakerOut is not null)
        {
            try
            {
                _speakerOut.Stop();
            }
            catch
            {
                // Ignore
            }

            _speakerOut.Dispose();
            _speakerOut = null;
        }

        _playbackBuffer = null;
    }

    private void OnMicAudioAvailable(object? sender, WaveInEventArgs e)
    {
        if (e.BytesRecorded < 2) return;

        var sampleCount = e.BytesRecorded / 2;
        double sumSq = 0;
        var encoded = new byte[sampleCount];

        for (var i = 0; i < sampleCount; i++)
        {
            var sample = BitConverter.ToInt16(e.Buffer, i * 2);
            sumSq += sample * (double)sample;
            encoded[i] = MuLawEncoder.LinearToMuLawSample(sample);
        }

        var rms = Math.Sqrt(sumSq / sampleCount) / 32768.0;
        var level = Snapshot.Muted ? 0.0 : Math.Min(1.0, rms * 6.0);
        if (Math.Abs(level - Snapshot.LocalLevel) > 0.05)
        {
            Publish(Snapshot with { LocalLevel = level });
        }

        if (Snapshot.Muted) return;

        foreach (var (_, pc) in _peers)
        {
            if (pc.connectionState == RTCPeerConnectionState.connected)
            {
                pc.SendAudio((uint)sampleCount, encoded);
            }
        }
    }

    private async Task ConnectSignalingAsync(string roomId, CancellationToken ct)
    {
        var baseUrl = (_options.SupabaseUrl ?? string.Empty).Trim().TrimEnd('/');
        var anonKey = (_options.SupabaseAnonKey ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(anonKey))
        {
            return;
        }

        _signalCts = new CancellationTokenSource();
        var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _signalCts.Token);

        var wsUrl = baseUrl.Replace("https://", "wss://", StringComparison.OrdinalIgnoreCase) +
                    $"/realtime/v1/websocket?apikey={Uri.EscapeDataString(anonKey)}&vsn=1.0.0";

        _signalWs = new ClientWebSocket();
        await _signalWs.ConnectAsync(new Uri(wsUrl), linked.Token);

        var joinMsg = new JsonObject
        {
            ["topic"] = $"realtime:voice-room:{roomId}",
            ["event"] = "phx_join",
            ["payload"] = new JsonObject
            {
                ["access_token"] = _cloud.CurrentSession?.AccessToken ?? anonKey,
            },
            ["ref"] = Interlocked.Increment(ref _refCounter).ToString(),
        };

        await _signalWs.SendAsync(Encoding.UTF8.GetBytes(joinMsg.ToJsonString()), WebSocketMessageType.Text, true, linked.Token);
        _ = Task.Run(() => RunSignalingLoopAsync(_signalWs, linked.Token), linked.Token);
    }

    private async Task RunSignalingLoopAsync(ClientWebSocket ws, CancellationToken ct)
    {
        var buf = new byte[32768];
        while (!ct.IsCancellationRequested && ws.State == WebSocketState.Open)
        {
            try
            {
                var result = await ws.ReceiveAsync(buf, ct);
                if (result.MessageType == WebSocketMessageType.Close) break;
                var json = Encoding.UTF8.GetString(buf, 0, result.Count);
                await HandleSignalFrameAsync(json, ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                break;
            }
        }
    }

    private async Task HandleSignalFrameAsync(string rawJson, CancellationToken ct)
    {
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("payload", out var wrapper)) return;
            if (!wrapper.TryGetProperty("event", out var evtEl)) return;
            if (!wrapper.TryGetProperty("payload", out var payload)) return;

            var evt = evtEl.GetString();
            var fromUserId = payload.TryGetProperty("userId", out var u) ? u.GetString() ?? string.Empty : string.Empty;
            if (string.IsNullOrWhiteSpace(fromUserId) || fromUserId == _selfProfile?.Id) return;

            if (evt == "peer-hello")
            {
                var peerState = new VoicePeerState(
                    fromUserId,
                    payload.TryGetProperty("username", out var un) ? un.GetString() ?? "Player" : "Player",
                    payload.TryGetProperty("tagCode", out var tc) ? tc.GetString() ?? "#00001" : "#00001",
                    payload.TryGetProperty("avatarUrl", out var av) ? av.GetString() ?? string.Empty : string.Empty,
                    payload.TryGetProperty("accentColor", out var ac) ? ac.GetString() ?? "#3B82F6" : "#3B82F6",
                    false,
                    false,
                    false,
                    null,
                    "connecting");
                _peerStates[fromUserId] = peerState;
                Publish(Snapshot with { Peers = [.. _peerStates.Values] });

                if (string.Compare(_selfProfile?.Id, fromUserId, StringComparison.Ordinal) < 0)
                {
                    var pc = GetOrCreatePeerConnection(fromUserId);
                    var offer = pc.createOffer(null);
                    await pc.setLocalDescription(offer);
                    await BroadcastPeerSignalAsync("sdp-offer", new JsonObject
                    {
                        ["userId"] = _selfProfile?.Id ?? string.Empty,
                        ["targetId"] = fromUserId,
                        ["sdp"] = offer.sdp,
                    }, ct);
                }
            }
            else if (evt == "sdp-offer" &&
                     payload.TryGetProperty("targetId", out var targetEl) &&
                     targetEl.GetString() == _selfProfile?.Id)
            {
                var pc = GetOrCreatePeerConnection(fromUserId);
                var sdp = payload.GetProperty("sdp").GetString() ?? string.Empty;
                pc.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.offer, sdp = sdp });
                var answer = pc.createAnswer(null);
                await pc.setLocalDescription(answer);
                await BroadcastPeerSignalAsync("sdp-answer", new JsonObject
                {
                    ["userId"] = _selfProfile?.Id ?? string.Empty,
                    ["targetId"] = fromUserId,
                    ["sdp"] = answer.sdp,
                }, ct);
            }
            else if (evt == "sdp-answer" &&
                     payload.TryGetProperty("targetId", out var ansTarget) &&
                     ansTarget.GetString() == _selfProfile?.Id)
            {
                if (_peers.TryGetValue(fromUserId, out var pc))
                {
                    var sdp = payload.GetProperty("sdp").GetString() ?? string.Empty;
                    pc.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = sdp });
                }
            }
            else if (evt == "ice-candidate" &&
                     payload.TryGetProperty("targetId", out var iceTarget) &&
                     iceTarget.GetString() == _selfProfile?.Id)
            {
                if (_peers.TryGetValue(fromUserId, out var pc))
                {
                    pc.addIceCandidate(new RTCIceCandidateInit
                    {
                        candidate = payload.GetProperty("candidate").GetString(),
                        sdpMid = payload.TryGetProperty("sdpMid", out var mid) ? mid.GetString() : null,
                    });
                }
            }
        }
        catch
        {
            // Ignore malformed peer signal packets
        }
    }

    private RTCPeerConnection GetOrCreatePeerConnection(string remoteUserId)
    {
        return _peers.GetOrAdd(remoteUserId, id =>
        {
            var pc = new RTCPeerConnection(new RTCConfiguration { iceServers = IceServers });
            var audioTrack = new MediaStreamTrack(
                SDPMediaTypesEnum.audio,
                false,
                [new SDPAudioVideoMediaFormat(SDPWellKnownMediaFormatsEnum.PCMU)]);
            pc.addTrack(audioTrack);

            pc.onicecandidate += candidate =>
            {
                if (candidate is null) return;
                _ = BroadcastPeerSignalAsync("ice-candidate", new JsonObject
                {
                    ["userId"] = _selfProfile?.Id ?? string.Empty,
                    ["targetId"] = id,
                    ["candidate"] = candidate.candidate,
                    ["sdpMid"] = candidate.sdpMid,
                }, CancellationToken.None);
            };

            pc.onconnectionstatechange += state =>
            {
                if (_peerStates.TryGetValue(id, out var existing))
                {
                    _peerStates[id] = existing with { ConnectionState = state.ToString().ToLowerInvariant() };
                    Publish(Snapshot with { Peers = [.. _peerStates.Values] });
                }
            };

            pc.OnRtpPacketReceived += (_, mediaType, rtpPacket) =>
            {
                if (Snapshot.Deafened || mediaType != SDPMediaTypesEnum.audio || _playbackBuffer is null) return;
                var muLawPayload = rtpPacket.Payload;
                var pcm = new byte[muLawPayload.Length * 2];
                for (var i = 0; i < muLawPayload.Length; i++)
                {
                    var sample = MuLawDecoder.MuLawToLinearSample(muLawPayload[i]);
                    pcm[i * 2] = (byte)(sample & 0xFF);
                    pcm[i * 2 + 1] = (byte)((sample >> 8) & 0xFF);
                }

                _playbackBuffer.AddSamples(pcm, 0, pcm.Length);
            };

            return pc;
        });
    }

    private async Task BroadcastPeerSignalAsync(string eventName, JsonObject innerPayload, CancellationToken ct)
    {
        if (_signalWs is not { State: WebSocketState.Open } || string.IsNullOrWhiteSpace(Snapshot.RoomId))
        {
            return;
        }

        var msg = new JsonObject
        {
            ["topic"] = $"realtime:voice-room:{Snapshot.RoomId}",
            ["event"] = "broadcast",
            ["payload"] = new JsonObject
            {
                ["type"] = "broadcast",
                ["event"] = eventName,
                ["payload"] = innerPayload,
            },
            ["ref"] = Interlocked.Increment(ref _refCounter).ToString(),
        };

        await _signalWs.SendAsync(Encoding.UTF8.GetBytes(msg.ToJsonString()), WebSocketMessageType.Text, true, ct);
    }

    private void Publish(VoiceEngineSnapshot next)
    {
        Snapshot = next;
        SnapshotChanged?.Invoke(this, next);
    }
}
