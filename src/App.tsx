import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Eye,
  Link2,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { soundSynth } from './game/audio';
import {
  ParkourViewport,
  type CameraMode,
  type HudTelemetry,
  type ViewportActions,
} from './game/ParkourViewport';
import {
  BIOMES,
  GAME_CONSTANTS,
  type ClientMessage,
  type PlayerNetState,
  type PlayerSlot,
  type RoomSnapshot,
  type ServerMessage,
} from './shared/protocol';

type ScreenState = 'title' | 'lobby' | 'playing';
type PlayMode = 'online' | 'local';

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((ms % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('title');
  const [playMode, setPlayMode] = useState<PlayMode>('online');
  const [lang, setLang] = useState<'fa' | 'en'>('fa');
  const langRef = useRef<'fa' | 'en'>('fa');
  langRef.current = lang;

  const [playerName, setPlayerName] = useState<string>('کوهنورد');
  const [joinCode, setJoinCode] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').toUpperCase().slice(0, 5);
  });

  const [wsConnected, setWsConnected] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [localSlot, setLocalSlot] = useState<PlayerSlot>(1);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);

  const [activeCheckpoint, setActiveCheckpoint] = useState(0);
  const [paused, setPaused] = useState(false);
  const [wonTimeMs, setWonTimeMs] = useState<number | null>(null);
  const [summitStatus, setSummitStatus] = useState({ p1: false, p2: false });
  const [muted, setMuted] = useState(false);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const [hud, setHud] = useState<HudTelemetry>({
    p1Altitude: 0,
    p2Altitude: 0,
    tensionPct: 0,
    biomeIndex: 0,
    biomeNameFa: 'اسکله آفتابی',
    biomeNameEn: 'Sunlit Timber Harbor',
    elapsedMs: 0,
    falls: 0,
    partnerDist: 3.2,
    speedMs: 0,
    cameraMode: 'third',
    pointerLocked: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const viewportActionsRef = useRef<ViewportActions | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const showBanner = useCallback((text: string) => {
    setBannerMsg(text);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => {
      setBannerMsg(null);
    }, 2800);
  }, []);

  const sendWs = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Persistent WebSocket lifecycle (never tears down on language switch)
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer = 0;
    let pingTimer = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setErrorMsg(null);
        ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));
          }
        }, 4000);
      };

      ws.onmessage = (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }

        const curFa = langRef.current === 'fa';

        if (msg.type === 'pong') {
          const rtt = Date.now() - msg.clientTime;
          const estimatedServerNow = msg.serverNow + rtt * 0.5;
          setServerClockOffsetMs(estimatedServerNow - Date.now());
          return;
        }

        if (msg.type === 'error') {
          setErrorMsg(msg.message);
          return;
        }

        if (msg.type === 'room_joined') {
          setErrorMsg(null);
          setLocalSlot(msg.slot);
          setRoom(msg.room);
          setPlayMode('online');
          setScreen(msg.room.status === 'playing' ? 'playing' : 'lobby');
          return;
        }

        if (msg.type === 'room_updated') {
          setRoom(msg.room);
          if (msg.room.status === 'lobby') {
            setScreen((prev) => (prev === 'playing' ? 'lobby' : prev));
            setPaused(false);
          }
          return;
        }

        if (msg.type === 'game_started') {
          setRoom(msg.room);
          setPlayMode('online');
          setActiveCheckpoint(0);
          setWonTimeMs(null);
          setPaused(false);
          setSummitStatus({ p1: false, p2: false });
          setScreen('playing');
          viewportActionsRef.current?.respawnToCheckpoint(0);
          return;
        }

        if (msg.type === 'partner_state') {
          viewportActionsRef.current?.updateRemotePartner(msg.state);
          return;
        }

        if (msg.type === 'checkpoint_unlocked') {
          setActiveCheckpoint(msg.index);
          soundSynth.playCheckpoint();
          showBanner(
            curFa ? `چک‌پوینت ${msg.index} باز شد!` : `Checkpoint ${msg.index} unlocked!`
          );
          return;
        }

        if (msg.type === 'respawn_all') {
          viewportActionsRef.current?.respawnToCheckpoint(msg.checkpointIndex);
          showBanner(curFa ? 'بازگشت تیمی به چک‌پوینت' : 'Team respawned at checkpoint');
          return;
        }

        if (msg.type === 'partner_pull') {
          viewportActionsRef.current?.applyPartnerPullImpulse(msg.dx, msg.dy, msg.dz);
          return;
        }

        if (msg.type === 'partner_ping') {
          viewportActionsRef.current?.triggerPingRing(msg.x, msg.y, msg.z);
          showBanner(curFa ? 'هم‌تیمی علامت داد: بیا اینجا!' : 'Partner pinged their location!');
          return;
        }

        if (msg.type === 'summit_status') {
          setSummitStatus({ p1: msg.p1OnSummit, p2: msg.p2OnSummit });
          return;
        }

        if (msg.type === 'match_won') {
          setWonTimeMs(msg.finishTimeMs);
          soundSynth.playVictory();
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        window.clearInterval(pingTimer);
        if (!closedByUnmount) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [showBanner]);

  const handleCreateLobby = () => {
    soundSynth.unlock();
    setErrorMsg(null);
    sendWs({ type: 'create_room', playerName });
  };

  const handleJoinLobby = () => {
    soundSynth.unlock();
    const cleaned = joinCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setErrorMsg(
        lang === 'fa' ? 'لطفاً کد ۵ حرفی لابی را وارد کن.' : 'Enter the 5-character room code.'
      );
      return;
    }
    setErrorMsg(null);
    sendWs({ type: 'join_room', code: cleaned, playerName });
  };

  const handleStartLocalCoop = () => {
    soundSynth.unlock();
    setErrorMsg(null);
    setPlayMode('local');
    setLocalSlot(1);
    setActiveCheckpoint(0);
    setWonTimeMs(null);
    setPaused(false);
    setScreen('playing');
  };

  const handleCopy = async (kind: 'code' | 'link') => {
    if (!room) return;
    const text =
      kind === 'code'
        ? room.code
        : `${window.location.origin}${window.location.pathname}?room=${room.code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSendLocalState = useCallback(
    (state: PlayerNetState) => {
      sendWs({ type: 'player_state', state });
    },
    [sendWs]
  );

  const handleCheckpointUnlocked = useCallback(
    (index: number) => {
      if (playMode === 'online') {
        sendWs({ type: 'checkpoint_touch', index });
      } else {
        setActiveCheckpoint(index);
        showBanner(
          langRef.current === 'fa'
            ? `چک‌پوینت ${index} باز شد!`
            : `Checkpoint ${index} unlocked!`
        );
      }
    },
    [playMode, sendWs, showBanner]
  );

  const handlePullPartner = useCallback(
    (dx: number, dy: number, dz: number) => {
      sendWs({ type: 'pull_partner', dx, dy, dz });
    },
    [sendWs]
  );

  const handleSummitTouch = useCallback(
    (onSummit: boolean) => {
      sendWs({ type: 'summit_touch', onSummit });
    },
    [sendWs]
  );

  const handlePingBeacon = useCallback(
    (x: number, y: number, z: number) => {
      if (playMode === 'online') {
        sendWs({ type: 'ping_beacon', x, y, z });
      }
    },
    [playMode, sendWs]
  );

  const handleRespawn = useCallback(() => {
    if (playMode === 'online') {
      sendWs({ type: 'request_respawn' });
    } else {
      viewportActionsRef.current?.respawnToCheckpoint(activeCheckpoint);
    }
  }, [playMode, sendWs, activeCheckpoint]);

  const toggleMute = () => {
    const next = !muted;
    soundSynth.muted = next;
    setMuted(next);
  };

  const p1Info = room?.players.find((p) => p.slot === 1);
  const p2Info = room?.players.find((p) => p.slot === 2);
  const partnerName =
    localSlot === 1 ? p2Info?.name || 'هم‌تیمی' : p1Info?.name || 'هم‌تیمی';
  const myAltitude = localSlot === 1 ? hud.p1Altitude : hud.p2Altitude;
  const partnerAltitude = localSlot === 1 ? hud.p2Altitude : hud.p1Altitude;

  const isFa = lang === 'fa';

  const cameraLabel = (m: CameraMode) => {
    if (m === 'pov') return isFa ? 'اول‌شخص POV' : 'First-Person POV';
    if (m === 'wide') return isFa ? 'نمای باز' : 'Wide View';
    return isFa ? 'سوم‌شخص' : 'Third-Person';
  };

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className="relative w-screen h-screen overflow-hidden bg-[#090d16] text-slate-100"
    >
      {/* Full-Bleed Live 3D World Viewport */}
      <ParkourViewport
        mode={screen === 'playing' ? playMode : 'preview'}
        localSlot={localSlot}
        partnerName={partnerName}
        localName={playerName}
        matchStartTime={room?.matchStartTime || 0}
        serverClockOffsetMs={serverClockOffsetMs}
        activeCheckpoint={activeCheckpoint}
        paused={paused}
        won={wonTimeMs !== null}
        onHudUpdate={setHud}
        onSendLocalState={handleSendLocalState}
        onCheckpointUnlocked={handleCheckpointUnlocked}
        onPullPartner={handlePullPartner}
        onSummitTouch={handleSummitTouch}
        onLocalWon={(ms) => setWonTimeMs(ms)}
        onPauseRequest={() => setPaused((p) => !p)}
        onRespawnHotkey={handleRespawn}
        onPingBeacon={handlePingBeacon}
        actionsRef={viewportActionsRef}
      />

      {/* Subtle First-Person POV Center Crosshair Dot */}
      {screen === 'playing' && hud.cameraMode === 'pov' && !paused && wonTimeMs === null && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
          <div className="w-2 h-2 rounded-full bg-white/85 border border-slate-900/70" />
        </div>
      )}

      {/* ==================================================================== */}
      {/* TITLE / MULTIPLAYER ENTRY SCREEN                                     */}
      {/* ==================================================================== */}
      {screen === 'title' && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 bg-gradient-to-t from-[#070b14]/88 via-[#070b14]/38 to-[#070b14]/60">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <svg
                width="38"
                height="38"
                viewBox="0 0 36 36"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect
                  width="36"
                  height="36"
                  rx="8"
                  fill="#0f172a"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                />
                <path
                  d="M11 23L16 13L21 19L25 11"
                  stroke="#fbbf24"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="11" cy="23" r="2.5" fill="#ff6b35" />
                <circle cx="25" cy="11" r="2.5" fill="#06b6d4" />
              </svg>
              <span className="text-xl font-black tracking-tight text-white">
                {isFa ? 'زنجیرِ آسمان' : 'SKYBOUND CHAIN'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={toggleMute}
                className="p-2.5 rounded-lg bg-[#0f172a]/92 border border-white/15 text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                title={isFa ? 'صدا' : 'Audio'}
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                onClick={() => setLang(isFa ? 'en' : 'fa')}
                className="px-3 py-2 rounded-lg bg-[#0f172a]/92 border border-white/15 text-xs font-bold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {isFa ? 'EN' : 'فارسی'}
              </button>
            </div>
          </div>

          <div className="max-w-xl w-full mx-auto my-auto bg-[#0b1120]/92 border border-white/15 rounded-2xl p-6 md:p-8 shadow-2xl space-y-6">
            <div className="space-y-2 text-center">
              <h1 className="text-3xl md:text-4xl font-black text-white leading-tight">
                {isFa ? 'صعود زنجیری دو نفره' : 'Chained Co-op Skyward Climb'}
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                {isFa
                  ? 'با دوستت به یک زنجیر وصل شو و از برج ۳۵۵ متری با ۶ دنیای متفاوت و نمای اول‌شخص POV بالا برو.'
                  : 'Tethered by a physical chain, climb a 355m skyward tower across 6 biomes in 3rd-Person or First-Person POV.'}
              </p>
            </div>

            {errorMsg && (
              <div className="px-4 py-2.5 rounded-lg bg-rose-950/92 border border-rose-500/40 text-rose-200 text-xs font-medium">
                {errorMsg}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {isFa ? 'نام بازیکن' : 'Player Name'}
                </label>
                <input
                  type="text"
                  maxLength={18}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder={isFa ? 'اسم خودت را بنویس...' : 'Your display name...'}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#141d33] border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  onClick={handleCreateLobby}
                  disabled={!wsConnected}
                  className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Users className="w-4 h-4" />
                  {isFa ? 'ساخت لابی دو نفره' : 'Create Online Lobby'}
                </button>

                <button
                  onClick={handleStartLocalCoop}
                  className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/15 text-white font-bold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 text-cyan-400" />
                  {isFa ? 'دو نفره روی یک کیبورد' : 'Local 2P (1 Keyboard)'}
                </button>
              </div>

              <div className="pt-3 border-t border-white/10">
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {isFa ? 'یا کد لابی دوستت را وارد کن' : 'Or join a friend’s lobby code'}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={5}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="K9M4P"
                    className="flex-1 px-4 py-2.5 rounded-lg bg-[#141d33] border border-white/15 text-sm font-mono-code tracking-widest text-center uppercase text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    onClick={handleJoinLobby}
                    disabled={!wsConnected}
                    className="px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isFa ? 'ورود به لابی' : 'Join'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="text-center text-xs text-slate-300/90">
            {isFa
              ? 'WASD حرکت · Space پرش · Shift اسپرینت · V تغییر دوربین (POV) · E کشیدن هم‌تیمی · G علامت‌گذاری · R چک‌پوینت'
              : 'WASD Move · Space Jump · Shift Sprint · V Camera (POV) · E Pull Partner · G Ping · R Checkpoint'}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* ONLINE LOBBY SCREEN                                                  */}
      {/* ==================================================================== */}
      {screen === 'lobby' && room && (
        <div className="fixed inset-0 z-20 flex items-center justify-center p-6 bg-[#070b14]/75">
          <div className="max-w-lg w-full bg-[#0b1120]/95 border border-white/15 rounded-2xl p-6 md:p-8 shadow-2xl space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-white">
                {isFa ? 'لابی صعود دو نفره' : 'Co-op Climb Lobby'}
              </h2>
              <button
                onClick={() => {
                  sendWs({ type: 'leave_room' });
                  setRoom(null);
                  setScreen('title');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                {isFa ? 'خروج از لابی' : 'Leave'}
              </button>
            </div>

            {errorMsg && (
              <div className="px-4 py-2.5 rounded-lg bg-rose-950/90 border border-rose-500/40 text-rose-200 text-xs font-medium">
                {errorMsg}
              </div>
            )}

            <div className="bg-[#121a2f] border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-400">
                  {isFa ? 'کد اختصاصی لابی' : 'Lobby Room Code'}
                </div>
                <div
                  dir="ltr"
                  className="text-2xl font-bold font-mono-code tracking-widest text-amber-400 mt-0.5"
                >
                  {room.code}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleCopy('code')}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-bold text-slate-100 cursor-pointer whitespace-nowrap"
                >
                  {copiedType === 'code' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {isFa ? 'کپی کد' : 'Copy Code'}
                </button>
                <button
                  onClick={() => handleCopy('link')}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/30 text-xs font-bold text-cyan-200 cursor-pointer whitespace-nowrap"
                >
                  {copiedType === 'link' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  {isFa ? 'کپی لینک دعوت' : 'Copy Invite Link'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 rounded-xl bg-[#121a2f] border border-orange-500/35 space-y-1">
                <div className="text-xs font-bold text-orange-400">
                  {isFa ? 'بازیکن ۱ (میزبان)' : 'Player 1 (Host)'}
                </div>
                <div className="text-base font-extrabold text-white truncate">
                  {p1Info?.name || '...'}
                </div>
                <div className="text-xs text-emerald-400">
                  {localSlot === 1
                    ? isFa
                      ? 'شما · متصل'
                      : 'You · Connected'
                    : isFa
                      ? 'متصل'
                      : 'Connected'}
                </div>
              </div>

              <div
                className={`p-4 rounded-xl bg-[#121a2f] border space-y-1 ${
                  p2Info ? 'border-cyan-500/35' : 'border-white/10 opacity-75'
                }`}
              >
                <div className="text-xs font-bold text-cyan-400">
                  {isFa ? 'بازیکن ۲ (هم‌تیمی)' : 'Player 2 (Partner)'}
                </div>
                <div className="text-base font-extrabold text-white truncate">
                  {p2Info
                    ? p2Info.name
                    : isFa
                      ? 'در انتظار ورود دوستت...'
                      : 'Waiting for friend...'}
                </div>
                <div className={`text-xs ${p2Info ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {p2Info
                    ? localSlot === 2
                      ? isFa
                        ? 'شما · متصل'
                        : 'You · Connected'
                      : isFa
                        ? 'متصل و آماده'
                        : 'Connected'
                    : isFa
                      ? 'لینک را برای دوستت بفرست'
                      : 'Send the invite link'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#121a2f] border border-white/10">
              <div>
                <div className="text-sm font-bold text-white">
                  {isFa ? 'چک‌پوینت‌های مسیر (هر ۵۵ متر)' : 'Path Checkpoints (Every 55m)'}
                </div>
                <div className="text-xs text-slate-400">
                  {isFa
                    ? 'با دکمه R هر دو نفر به آخرین چک‌پوینت برمی‌گردید'
                    : 'Press R to respawn both climbers at latest beacon'}
                </div>
              </div>
              {localSlot === 1 ? (
                <button
                  onClick={() =>
                    sendWs({
                      type: 'update_settings',
                      checkpointsEnabled: !room.checkpointsEnabled,
                    })
                  }
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                    room.checkpointsEnabled
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-700 text-slate-200'
                  }`}
                >
                  {room.checkpointsEnabled ? (isFa ? 'فعال' : 'ON') : isFa ? 'غیرفعال' : 'OFF'}
                </button>
              ) : (
                <span className="text-xs font-bold text-slate-300">
                  {room.checkpointsEnabled ? (isFa ? 'فعال' : 'ON') : isFa ? 'غیرفعال' : 'OFF'}
                </span>
              )}
            </div>

            {localSlot === 1 ? (
              <button
                onClick={() => sendWs({ type: 'start_game' })}
                disabled={!p1Info || !p2Info}
                className="w-full py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black text-base transition-colors cursor-pointer"
              >
                {p2Info
                  ? isFa
                    ? 'شروع صعود زنجیری!'
                    : 'Start Chained Climb!'
                  : isFa
                    ? 'منتظر پیوستن نفر دوم...'
                    : 'Waiting for Player 2...'}
              </button>
            ) : (
              <div className="text-center py-3 rounded-xl bg-slate-800/80 border border-white/10 text-sm font-bold text-slate-200">
                {isFa
                  ? 'لابی آماده است — منتظر استارت میزبان...'
                  : 'Connected — waiting for host to start...'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* IN-GAME LOW-OCCLUSION HUD                                            */}
      {/* ==================================================================== */}
      {screen === 'playing' && (
        <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-4 md:p-5">
          <div className="flex items-start justify-between gap-4">
            {/* Altitude, Biome Ladder & Speed */}
            <div className="bg-[#0b1120]/90 border border-white/15 rounded-xl px-4 py-3 min-w-[215px] space-y-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs text-slate-400">
                  {isFa ? 'ارتفاع فعلی' : 'Altitude'}
                </span>
                <span className="text-xl font-black font-mono-code text-amber-400 tabular-nums">
                  {myAltitude}m
                  <span className="text-xs font-normal text-slate-400">
                    {' '}
                    / {GAME_CONSTANTS.SUMMIT_ALTITUDE}m
                  </span>
                </span>
              </div>

              <div className="relative h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-orange-500 to-amber-400"
                  style={{
                    width: `${Math.min(100, (myAltitude / GAME_CONSTANTS.SUMMIT_ALTITUDE) * 100)}%`,
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-1.5 bg-cyan-400"
                  style={{
                    left: `${Math.min(98, (partnerAltitude / GAME_CONSTANTS.SUMMIT_ALTITUDE) * 100)}%`,
                  }}
                />
              </div>

              {/* 6-Biome Vertical Milestone Steps */}
              <div className="flex items-center gap-1 pt-0.5">
                {BIOMES.map((b, idx) => (
                  <div
                    key={b.id}
                    className={`h-1 flex-1 rounded-sm ${
                      idx <= hud.biomeIndex ? 'bg-amber-400' : 'bg-slate-700'
                    }`}
                  />
                ))}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>{isFa ? hud.biomeNameFa : hud.biomeNameEn}</span>
                <span className="text-cyan-300 tabular-nums font-mono-code">
                  {hud.speedMs} m/s
                </span>
              </div>
            </div>

            {/* Center Timer & Checkpoints */}
            <div className="bg-[#0b1120]/90 border border-white/15 rounded-xl px-5 py-2.5 text-center">
              <div
                dir="ltr"
                className="text-xl font-black font-mono-code text-white tabular-nums"
              >
                {formatTimer(hud.elapsedMs)}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {isFa
                  ? `چک‌پوینت ${activeCheckpoint} / 6 · هم‌تیمی ${partnerAltitude}m · سقوط ${hud.falls}`
                  : `CP ${activeCheckpoint} / 6 · Partner ${partnerAltitude}m · Falls ${hud.falls}`}
              </div>
            </div>

            {/* Top-Right Action Buttons (Camera POV toggle, Ping, Respawn, Mute, Pause) */}
            <div className="pointer-events-auto flex items-center gap-1.5 flex-wrap justify-end">
              {playMode === 'online' && (
                <button
                  onClick={() => viewportActionsRef.current?.cycleCameraMode()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0b1120]/92 hover:bg-slate-800 border border-white/15 text-xs font-bold text-cyan-300 cursor-pointer whitespace-nowrap"
                  title={isFa ? 'تغییر زاویه دوربین (V)' : 'Switch Camera (V)'}
                >
                  {hud.cameraMode === 'pov' ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{cameraLabel(hud.cameraMode)} (V)</span>
                </button>
              )}

              <button
                onClick={() => viewportActionsRef.current?.sendLocalPing()}
                className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#0b1120]/92 hover:bg-slate-800 border border-white/15 text-xs font-bold text-slate-100 cursor-pointer"
                title={isFa ? 'علامت به هم‌تیمی (G)' : 'Ping Partner (G)'}
              >
                <MapPin className="w-3.5 h-3.5 text-sky-400" />
              </button>

              <button
                onClick={handleRespawn}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0b1120]/92 hover:bg-slate-800 border border-white/15 text-xs font-bold text-slate-100 cursor-pointer whitespace-nowrap"
                title={isFa ? 'بازگشت به چک‌پوینت (R)' : 'Respawn (R)'}
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">{isFa ? 'چک‌پوینت (R)' : 'Respawn (R)'}</span>
              </button>

              <button
                onClick={toggleMute}
                className="p-2 rounded-lg bg-[#0b1120]/92 hover:bg-slate-800 border border-white/15 text-slate-200 cursor-pointer"
                title={isFa ? 'صدا' : 'Audio'}
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                onClick={() => setPaused((p) => !p)}
                className="p-2 rounded-lg bg-[#0b1120]/92 hover:bg-slate-800 border border-white/15 text-slate-200 cursor-pointer"
                title={isFa ? 'توقف (Esc)' : 'Pause (Esc)'}
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-col items-center gap-2">
            {bannerMsg && (
              <div className="px-5 py-2 rounded-xl bg-emerald-950/92 border border-emerald-400/40 text-emerald-200 text-sm font-extrabold shadow-lg">
                {bannerMsg}
              </div>
            )}
            {playMode === 'online' &&
              (summitStatus.p1 || summitStatus.p2) &&
              wonTimeMs === null && (
                <div className="px-5 py-2 rounded-xl bg-amber-950/92 border border-amber-400/40 text-amber-200 text-xs font-bold">
                  {isFa
                    ? 'یک نفر به قله رسید! هم‌تیمی را هم بالا بکش تا بازی تمام شود.'
                    : 'One climber reached the summit! Bring your partner onto the altar to win!'}
                </div>
              )}
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="bg-[#0b1120]/90 border border-white/15 rounded-xl px-4 py-2 flex items-center gap-3 min-w-[290px]">
              <span className="text-xs font-bold text-slate-300 whitespace-nowrap">
                {isFa ? 'کشش زنجیر' : 'Chain Tension'}
              </span>
              <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-colors duration-100 ${
                    hud.tensionPct > 78
                      ? 'bg-rose-500'
                      : hud.tensionPct > 45
                        ? 'bg-amber-400'
                        : 'bg-cyan-400'
                  }`}
                  style={{ width: `${hud.tensionPct}%` }}
                />
              </div>
              <span className="text-xs font-mono-code font-bold text-slate-200 tabular-nums whitespace-nowrap">
                {hud.tensionPct}% · {hud.partnerDist}m
              </span>
            </div>

            <div className="px-3 py-1 rounded-lg bg-[#0b1120]/82 text-[11px] text-slate-300 text-center">
              {playMode === 'local'
                ? isFa
                  ? 'نفر ۱: WASD + Space · نفر ۲: فلش‌ها + Enter · دوربین: کلیک/کشیدن ماوس · G علامت · R چک‌پوینت'
                  : 'P1: WASD + Space · P2: Arrows + Enter · Mouse Drag Camera · G Ping · R Respawn'
                : isFa
                  ? 'WASD حرکت · Space پرش · Shift اسپرینت · V تغییر دوربین (POV) · E کشیدن هم‌تیمی · G علامت · R چک‌پوینت'
                  : 'WASD Move · Space Jump · Shift Sprint · V Camera (POV) · E Pull Partner · G Ping · R Respawn'}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* PAUSE MODAL                                                          */}
      {/* ==================================================================== */}
      {screen === 'playing' && paused && wonTimeMs === null && (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-6 bg-[#070b14]/80">
          <div className="max-w-sm w-full bg-[#0b1120] border border-white/15 rounded-2xl p-6 space-y-4 text-center shadow-2xl">
            <h3 className="text-xl font-black text-white">
              {isFa ? 'توقف موقت' : 'Game Paused'}
            </h3>
            <p className="text-xs text-slate-400">
              {playMode === 'online' && room
                ? `${isFa ? 'کد لابی:' : 'Lobby:'} ${room.code}`
                : isFa
                  ? 'حالت دو نفره محلی'
                  : 'Local 2-Player Co-op'}
            </p>
            <div className="space-y-2.5 pt-2">
              <button
                onClick={() => setPaused(false)}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                {isFa ? 'ادامه صعود' : 'Resume Climb'}
              </button>
              <button
                onClick={() => {
                  handleRespawn();
                  setPaused(false);
                }}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm cursor-pointer"
              >
                {isFa ? 'بازگشت به چک‌پوینت' : 'Respawn at Checkpoint'}
              </button>
              <button
                onClick={() => {
                  if (playMode === 'online') {
                    sendWs({ type: 'leave_room' });
                    setRoom(null);
                  }
                  setPaused(false);
                  setScreen('title');
                }}
                className="w-full py-2.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 border border-rose-500/30 text-rose-200 font-bold text-sm cursor-pointer"
              >
                {isFa ? 'بازگشت به منوی اصلی' : 'Exit to Main Menu'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* VICTORY MODAL                                                        */}
      {/* ==================================================================== */}
      {screen === 'playing' && wonTimeMs !== null && (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-6 bg-[#070b14]/82">
          <div className="max-w-md w-full bg-[#0b1120] border border-amber-400/35 rounded-2xl p-7 space-y-5 text-center shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-400">
              <Trophy className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-white">
                {isFa ? 'فتح قله آسمان!' : 'Summit Conquered!'}
              </h2>
              <p className="text-sm text-slate-300">
                {isFa
                  ? 'شما و هم‌تیمی‌ات با زنجیر متصل، کل برج ۳۵۵ متری را فتح کردید!'
                  : 'You and your chained partner conquered the entire 355m tower!'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-[#121a2f] border border-white/10 rounded-xl p-4">
              <div>
                <div className="text-xs text-slate-400">{isFa ? 'زمان نهایی' : 'Final Time'}</div>
                <div dir="ltr" className="text-xl font-black font-mono-code text-amber-400">
                  {formatTimer(wonTimeMs)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">{isFa ? 'تعداد سقوط' : 'Total Falls'}</div>
                <div className="text-xl font-black font-mono-code text-cyan-300 tabular-nums">
                  {hud.falls}
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  if (playMode === 'online') {
                    sendWs({ type: 'restart_game' });
                  } else {
                    setWonTimeMs(null);
                    setActiveCheckpoint(0);
                    viewportActionsRef.current?.respawnToCheckpoint(0);
                  }
                }}
                className="flex-1 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                {isFa ? 'صعود دوباره' : 'Climb Again'}
              </button>
              <button
                onClick={() => {
                  if (playMode === 'online') {
                    sendWs({ type: 'leave_room' });
                    setRoom(null);
                  }
                  setWonTimeMs(null);
                  setScreen('title');
                }}
                className="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm cursor-pointer"
              >
                {isFa ? 'منو' : 'Menu'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
