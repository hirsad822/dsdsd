import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientMessage,
  PlayerSlot,
  RoomSnapshot,
  ServerMessage,
} from './src/shared/protocol.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ClientSession {
  ws: WebSocket;
  roomCode: string | null;
  slot: PlayerSlot | null;
  name: string;
}

interface RoomState {
  code: string;
  status: 'lobby' | 'playing' | 'won';
  checkpointsEnabled: boolean;
  currentCheckpointIndex: number;
  matchStartTime: number;
  finishTimeMs: number | null;
  p1OnSummit: boolean;
  p2OnSummit: boolean;
  players: {
    1: { session: ClientSession | null; name: string; ready: boolean };
    2: { session: ClientSession | null; name: string; ready: boolean };
  };
  lastActivity: number;
}

const rooms = new Map<string, RoomState>();
const sessions = new Map<WebSocket, ClientSession>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function send(ws: WebSocket | null | undefined, msg: ServerMessage) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}

function buildRoomSnapshot(room: RoomState): RoomSnapshot {
  const players: RoomSnapshot['players'] = [];
  if (room.players[1].session) {
    players.push({
      slot: 1,
      name: room.players[1].name,
      ready: room.players[1].ready,
      connected: true,
    });
  }
  if (room.players[2].session) {
    players.push({
      slot: 2,
      name: room.players[2].name,
      ready: room.players[2].ready,
      connected: true,
    });
  }
  return {
    code: room.code,
    status: room.status,
    checkpointsEnabled: room.checkpointsEnabled,
    currentCheckpointIndex: room.currentCheckpointIndex,
    matchStartTime: room.matchStartTime,
    serverNow: Date.now(),
    finishTimeMs: room.finishTimeMs,
    players,
  };
}

function broadcastRoom(room: RoomState, msg: ServerMessage) {
  send(room.players[1].session?.ws, msg);
  send(room.players[2].session?.ws, msg);
}

function getPartnerSession(room: RoomState, slot: PlayerSlot): ClientSession | null {
  return slot === 1 ? room.players[2].session : room.players[1].session;
}

function leaveCurrentRoom(session: ClientSession) {
  if (!session.roomCode || !session.slot) return;
  const room = rooms.get(session.roomCode);
  const slot = session.slot;
  session.roomCode = null;
  session.slot = null;

  if (!room) return;
  room.players[slot].session = null;
  room.players[slot].ready = false;
  room.lastActivity = Date.now();

  if (slot === 1) room.p1OnSummit = false;
  else room.p2OnSummit = false;

  const remaining = getPartnerSession(room, slot);
  if (!remaining) {
    rooms.delete(room.code);
    return;
  }

  // Promote P2 to P1 if host left during lobby
  if (slot === 1 && room.status === 'lobby' && room.players[2].session) {
    const p2 = room.players[2];
    room.players[1] = { session: p2.session, name: p2.name, ready: p2.ready };
    room.players[2] = { session: null, name: '', ready: false };
    if (room.players[1].session) {
      room.players[1].session.slot = 1;
      send(room.players[1].session.ws, {
        type: 'room_joined',
        slot: 1,
        room: buildRoomSnapshot(room),
      });
    }
  } else {
    if (room.status === 'playing') {
      room.status = 'lobby';
    }
    broadcastRoom(room, {
      type: 'room_updated',
      room: buildRoomSnapshot(room),
    });
  }
}

// Cleanup stale idle rooms every 5 minutes
setInterval(() => {
  const cutoff = Date.now() - 1000 * 60 * 60;
  for (const [code, room] of rooms.entries()) {
    if (room.lastActivity < cutoff) {
      rooms.delete(code);
    }
  }
}, 1000 * 60 * 5);

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const pathname = new URL(request.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  wss.on('connection', (ws) => {
    const session: ClientSession = {
      ws,
      roomCode: null,
      slot: null,
      name: 'بازیکن',
    };
    sessions.set(ws, session);

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        send(ws, { type: 'pong', clientTime: msg.clientTime, serverNow: Date.now() });
        return;
      }

      if (msg.type === 'create_room') {
        leaveCurrentRoom(session);
        const cleanName = (msg.playerName || 'بازیکن ۱').trim().slice(0, 18) || 'بازیکن ۱';
        session.name = cleanName;
        const code = generateRoomCode();
        const room: RoomState = {
          code,
          status: 'lobby',
          checkpointsEnabled: true,
          currentCheckpointIndex: 0,
          matchStartTime: 0,
          finishTimeMs: null,
          p1OnSummit: false,
          p2OnSummit: false,
          players: {
            1: { session, name: cleanName, ready: true },
            2: { session: null, name: '', ready: false },
          },
          lastActivity: Date.now(),
        };
        rooms.set(code, room);
        session.roomCode = code;
        session.slot = 1;
        send(ws, { type: 'room_joined', slot: 1, room: buildRoomSnapshot(room) });
        return;
      }

      if (msg.type === 'join_room') {
        const targetCode = (msg.code || '').trim().toUpperCase();
        const room = rooms.get(targetCode);
        if (!room) {
          send(ws, {
            type: 'error',
            code: 'ROOM_NOT_FOUND',
            message: 'لابی با این کد پیدا نشد. کد را بررسی کن یا لابی جدید بساز.',
          });
          return;
        }
        if (room.players[1].session && room.players[2].session) {
          send(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: 'این لابی در حال حاضر دو نفره و تکمیل است.',
          });
          return;
        }

        leaveCurrentRoom(session);
        const cleanName = (msg.playerName || 'بازیکن ۲').trim().slice(0, 18) || 'بازیکن ۲';
        session.name = cleanName;
        const freeSlot: PlayerSlot = room.players[1].session ? 2 : 1;
        room.players[freeSlot] = { session, name: cleanName, ready: true };
        room.lastActivity = Date.now();
        session.roomCode = room.code;
        session.slot = freeSlot;

        const snapshot = buildRoomSnapshot(room);
        send(ws, { type: 'room_joined', slot: freeSlot, room: snapshot });
        const partner = getPartnerSession(room, freeSlot);
        if (partner) {
          send(partner.ws, { type: 'room_updated', room: snapshot });
        }
        return;
      }

      if (msg.type === 'leave_room') {
        leaveCurrentRoom(session);
        return;
      }

      if (!session.roomCode || !session.slot) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;
      room.lastActivity = Date.now();

      if (msg.type === 'set_ready') {
        room.players[session.slot].ready = Boolean(msg.ready);
        broadcastRoom(room, { type: 'room_updated', room: buildRoomSnapshot(room) });
        return;
      }

      if (msg.type === 'update_settings') {
        if (session.slot !== 1) return;
        room.checkpointsEnabled = Boolean(msg.checkpointsEnabled);
        broadcastRoom(room, { type: 'room_updated', room: buildRoomSnapshot(room) });
        return;
      }

      if (msg.type === 'start_game' || msg.type === 'restart_game') {
        if (session.slot !== 1 && msg.type === 'start_game') return;
        if (!room.players[1].session || !room.players[2].session) {
          send(ws, {
            type: 'error',
            code: 'NEED_PARTNER',
            message: 'برای شروع بازی دو نفره باید دوستت هم وارد لابی شود.',
          });
          return;
        }
        room.status = 'playing';
        room.currentCheckpointIndex = 0;
        room.matchStartTime = Date.now();
        room.finishTimeMs = null;
        room.p1OnSummit = false;
        room.p2OnSummit = false;
        broadcastRoom(room, { type: 'game_started', room: buildRoomSnapshot(room) });
        return;
      }

      if (msg.type === 'player_state') {
        const partner = getPartnerSession(room, session.slot);
        if (partner) {
          send(partner.ws, {
            type: 'partner_state',
            state: {
              ...msg.state,
              slot: session.slot,
            },
          });
        }
        return;
      }

      if (msg.type === 'checkpoint_touch') {
        if (!room.checkpointsEnabled || room.status !== 'playing') return;
        if (msg.index > room.currentCheckpointIndex) {
          room.currentCheckpointIndex = msg.index;
          broadcastRoom(room, {
            type: 'checkpoint_unlocked',
            index: msg.index,
            bySlot: session.slot,
          });
        }
        return;
      }

      if (msg.type === 'request_respawn') {
        if (room.status !== 'playing') return;
        const cp = room.checkpointsEnabled ? room.currentCheckpointIndex : 0;
        broadcastRoom(room, { type: 'respawn_all', checkpointIndex: cp });
        return;
      }

      if (msg.type === 'pull_partner') {
        const partner = getPartnerSession(room, session.slot);
        if (partner) {
          send(partner.ws, {
            type: 'partner_pull',
            dx: Math.max(-18, Math.min(18, msg.dx)),
            dy: Math.max(-18, Math.min(18, msg.dy)),
            dz: Math.max(-18, Math.min(18, msg.dz)),
          });
        }
        return;
      }

      if (msg.type === 'ping_beacon') {
        const partner = getPartnerSession(room, session.slot);
        if (partner) {
          send(partner.ws, {
            type: 'partner_ping',
            x: msg.x,
            y: msg.y,
            z: msg.z,
          });
        }
        return;
      }

      if (msg.type === 'summit_touch') {
        if (room.status !== 'playing') return;
        if (session.slot === 1) room.p1OnSummit = Boolean(msg.onSummit);
        else room.p2OnSummit = Boolean(msg.onSummit);

        broadcastRoom(room, {
          type: 'summit_status',
          p1OnSummit: room.p1OnSummit,
          p2OnSummit: room.p2OnSummit,
        });

        if (room.p1OnSummit && room.p2OnSummit) {
          room.status = 'won';
          room.finishTimeMs = Date.now() - room.matchStartTime;
          broadcastRoom(room, { type: 'match_won', finishTimeMs: room.finishTimeMs });
        }
        return;
      }
    });

    ws.on('close', () => {
      leaveCurrentRoom(session);
      sessions.delete(ws);
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
