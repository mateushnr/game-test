import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 8080);
const HEARTBEAT_INTERVAL_MS = 15_000; // Keeps AWS CloudFront WebSockets alive (< 30s idle timeout)
const MAX_ROOM_NAME_LEN = 32;
const MAX_PLAYER_NAME_LEN = 20;

const VALID_DUELISTS = new Set(['musashi', 'kojirou']);

/**
 * 100% in-memory ephemeral room store (ZERO database / ZERO disk persistence).
 * When players leave or disconnect, rooms vanish immediately from RAM.
 */
const rooms = new Map();
const clients = new Map(); // clientId -> ClientSession

function sanitizeText(raw, fallback, maxLen) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : fallback;
}

function generateId(bytes = 4) {
  return crypto.randomBytes(bytes).toString('hex');
}

function safeSend(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  } catch {
    // Socket closed mid-send; cleanup runs on 'close' event
  }
}

function getPublicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    list.push({
      id: room.id,
      name: room.name,
      hostName: room.p1 ? room.p1.name : 'Espadachim',
      guestName: room.p2 ? room.p2.name : null,
      playerCount: room.p2 ? 2 : 1,
      phase: room.phase,
      createdAt: room.createdAt,
    });
  }
  // Open WAITING rooms first, newest first
  list.sort((a, b) => {
    if (a.phase === 'WAITING' && b.phase !== 'WAITING') return -1;
    if (a.phase !== 'WAITING' && b.phase === 'WAITING') return 1;
    return b.createdAt - a.createdAt;
  });
  return list;
}

function broadcastRoomList() {
  const payload = JSON.stringify({
    type: 'room_list',
    rooms: getPublicRoomList(),
  });
  for (const client of clients.values()) {
    // Skip active duelists to avoid wasting bandwidth mid-combat
    if (client.roomId) {
      const room = rooms.get(client.roomId);
      if (room && room.phase === 'DUEL') continue;
    }
    safeSend(client.ws, payload);
  }
}

function buildRoomStatePayload(room) {
  return {
    type: 'room_state',
    room: {
      id: room.id,
      name: room.name,
      phase: room.phase,
      matchId: room.matchId,
      p1: room.p1
        ? {
            id: room.p1.id,
            name: room.p1.name,
            duelistId: room.p1.duelistId,
            ready: room.p1.ready,
            rematchVote: room.p1.rematchVote,
          }
        : null,
      p2: room.p2
        ? {
            id: room.p2.id,
            name: room.p2.name,
            duelistId: room.p2.duelistId,
            ready: room.p2.ready,
            rematchVote: room.p2.rematchVote,
          }
        : null,
    },
  };
}

function sendRoomState(room) {
  const msg = JSON.stringify(buildRoomStatePayload(room));
  if (room.p1) safeSend(room.p1.client.ws, msg);
  if (room.p2) safeSend(room.p2.client.ws, msg);
}

function getSlotForClient(room, clientId) {
  if (room.p1 && room.p1.id === clientId) return 'p1';
  if (room.p2 && room.p2.id === clientId) return 'p2';
  return null;
}

function startDuelInRoom(room) {
  if (!room.p1 || !room.p2) return;
  room.phase = 'DUEL';
  room.matchId += 1;
  room.p1.ready = false;
  room.p2.ready = false;
  room.p1.rematchVote = null;
  room.p2.rematchVote = null;

  const startPayload = JSON.stringify({
    type: 'duel_start',
    roomId: room.id,
    matchId: room.matchId,
    p1Name: room.p1.name,
    p2Name: room.p2.name,
    p1Duelist: room.p1.duelistId,
    p2Duelist: room.p2.duelistId,
  });

  safeSend(room.p1.client.ws, startPayload);
  safeSend(room.p2.client.ws, startPayload);
  sendRoomState(room);
  broadcastRoomList();
}

function removeClientFromRoom(client, reason = 'left') {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  client.roomId = null;
  if (!room) return;

  const slot = getSlotForClient(room, client.id);
  const otherSeat = slot === 'p1' ? room.p2 : room.p1;

  // Close room cleanly and inform the other player if someone was inside
  rooms.delete(room.id);

  if (otherSeat) {
    otherSeat.client.roomId = null;
    safeSend(otherSeat.client.ws, {
      type: 'room_closed',
      roomId: room.id,
      reason: reason === 'disconnect' ? 'opponent_disconnected' : 'opponent_left',
      leaverName: slot === 'p1' ? room.p1?.name : room.p2?.name,
    });
  }

  broadcastRoomList();
}

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/ws/health' || req.url === '/') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'duelo-de-ganryu-ws',
        clients: clients.size,
        rooms: rooms.size,
      })
    );
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 64 * 1024,
});

wss.on('connection', (ws, req) => {
  // Accept connections on /ws or /
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath !== '/ws' && urlPath !== '/') {
    ws.close(1008, 'Invalid WebSocket path');
    return;
  }

  const clientId = generateId(6);
  const client = {
    id: clientId,
    ws,
    roomId: null,
    isAlive: true,
  };
  clients.set(clientId, client);

  safeSend(ws, {
    type: 'welcome',
    clientId,
    rooms: getPublicRoomList(),
  });

  ws.on('pong', () => {
    client.isAlive = true;
  });

  ws.on('message', (rawBuf) => {
    client.isAlive = true;
    const rawStr = rawBuf.toString('utf8');

    let msg;
    try {
      msg = JSON.parse(rawStr);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    // Fast path for high-frequency real-time combat packets
    if (msg.type === 'p2_input') {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || room.phase !== 'DUEL' || !room.p1 || !room.p2) return;
      if (room.p2.id !== client.id) return;
      safeSend(room.p1.client.ws, rawStr);
      return;
    }

    if (msg.type === 'net_state' || msg.type === 'net_events') {
      if (!client.roomId) return;
      const room = rooms.get(client.roomId);
      if (!room || (room.phase !== 'DUEL' && room.phase !== 'RESULT') || !room.p1 || !room.p2) return;
      if (room.p1.id !== client.id) return;
      safeSend(room.p2.client.ws, rawStr);
      return;
    }

    switch (msg.type) {
      case 'ping': {
        safeSend(ws, { type: 'pong', ts: typeof msg.ts === 'number' ? msg.ts : Date.now() });
        break;
      }

      case 'list_rooms': {
        safeSend(ws, { type: 'room_list', rooms: getPublicRoomList() });
        break;
      }

      case 'create_room': {
        if (client.roomId) {
          removeClientFromRoom(client, 'left');
        }
        const playerName = sanitizeText(msg.playerName, 'Espadachim', MAX_PLAYER_NAME_LEN);
        const roomName = sanitizeText(msg.roomName, `Duelo de ${playerName}`, MAX_ROOM_NAME_LEN);
        const roomId = generateId(3).toUpperCase();

        const room = {
          id: roomId,
          name: roomName,
          phase: 'WAITING',
          matchId: 0,
          createdAt: Date.now(),
          p1: {
            id: client.id,
            client,
            name: playerName,
            duelistId: 'musashi',
            ready: false,
            rematchVote: null,
          },
          p2: null,
        };

        rooms.set(roomId, room);
        client.roomId = roomId;

        safeSend(ws, {
          type: 'room_joined',
          roomId,
          seat: 'p1',
        });
        sendRoomState(room);
        broadcastRoomList();
        break;
      }

      case 'join_room': {
        if (client.roomId) {
          removeClientFromRoom(client, 'left');
        }
        const targetId = typeof msg.roomId === 'string' ? msg.roomId.trim().toUpperCase() : '';
        const room = rooms.get(targetId);

        if (!room) {
          safeSend(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Esta sala não existe mais.' });
          safeSend(ws, { type: 'room_list', rooms: getPublicRoomList() });
          return;
        }
        if (room.p2 || room.phase !== 'WAITING') {
          safeSend(ws, { type: 'error', code: 'ROOM_FULL', message: 'Esta sala já está cheia.' });
          safeSend(ws, { type: 'room_list', rooms: getPublicRoomList() });
          return;
        }

        const playerName = sanitizeText(msg.playerName, 'Desafiante', MAX_PLAYER_NAME_LEN);
        room.p2 = {
          id: client.id,
          client,
          name: playerName,
          duelistId: 'kojirou',
          ready: false,
          rematchVote: null,
        };
        room.phase = 'SELECT';
        room.p1.ready = false;
        room.p1.rematchVote = null;
        client.roomId = room.id;

        safeSend(ws, {
          type: 'room_joined',
          roomId: room.id,
          seat: 'p2',
        });
        sendRoomState(room);
        broadcastRoomList();
        break;
      }

      case 'leave_room': {
        removeClientFromRoom(client, 'left');
        safeSend(ws, { type: 'room_list', rooms: getPublicRoomList() });
        break;
      }

      case 'select_duelist': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.phase !== 'SELECT' || !room.p1 || !room.p2) return;

        const slot = getSlotForClient(room, client.id);
        if (!slot) return;
        const seat = room[slot];

        if (VALID_DUELISTS.has(msg.duelistId)) {
          // Changing character cancels ready status so opponent sees the new pick
          if (seat.duelistId !== msg.duelistId) {
            seat.duelistId = msg.duelistId;
            seat.ready = false;
          }
        }
        if (typeof msg.ready === 'boolean') {
          seat.ready = msg.ready;
        }

        if (room.p1.ready && room.p2.ready) {
          startDuelInRoom(room);
        } else {
          sendRoomState(room);
        }
        break;
      }

      case 'duel_over': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.phase !== 'DUEL' || !room.p1 || !room.p2) return;
        if (room.p1.id !== client.id) return; // Host authoritative

        room.phase = 'RESULT';
        room.p1.rematchVote = null;
        room.p2.rematchVote = null;

        const overPayload = JSON.stringify({
          type: 'duel_over',
          matchId: room.matchId,
          winnerSeat: msg.winnerSeat === 'p1' ? 'p1' : 'p2',
          p1Snapshot: msg.p1Snapshot,
          p2Snapshot: msg.p2Snapshot,
          stats: msg.stats,
        });
        safeSend(room.p1.client.ws, overPayload);
        safeSend(room.p2.client.ws, overPayload);
        sendRoomState(room);
        broadcastRoomList();
        break;
      }

      case 'vote_rematch': {
        if (!client.roomId) return;
        const room = rooms.get(client.roomId);
        if (!room || room.phase !== 'RESULT' || !room.p1 || !room.p2) return;

        const slot = getSlotForClient(room, client.id);
        if (!slot) return;
        const vote = msg.mode === 'same' || msg.mode === 'select' ? msg.mode : null;
        room[slot].rematchVote = vote;

        const v1 = room.p1.rematchVote;
        const v2 = room.p2.rematchVote;

        if (v1 && v2) {
          if (v1 === 'select' || v2 === 'select') {
            // Either player wants to change character -> both agreed to play again, go to Select!
            room.phase = 'SELECT';
            room.p1.ready = false;
            room.p2.ready = false;
            room.p1.rematchVote = null;
            room.p2.rematchVote = null;
            sendRoomState(room);
            broadcastRoomList();
          } else {
            // Both voted immediate rematch with same characters!
            startDuelInRoom(room);
          }
        } else {
          sendRoomState(room);
        }
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    clients.delete(clientId);
    removeClientFromRoom(client, 'disconnect');
  });

  ws.on('error', () => {
    // Handled cleanly in 'close'
  });
});

// Keep-alive heartbeat (prevents AWS CloudFront 30s idle disconnect & cleans dead sockets)
const heartbeatTimer = setInterval(() => {
  for (const [id, client] of clients.entries()) {
    if (!client.isAlive) {
      try {
        client.ws.terminate();
      } catch {
        // ignore
      }
      clients.delete(id);
      removeClientFromRoom(client, 'disconnect');
      continue;
    }
    client.isAlive = false;
    try {
      client.ws.ping();
    } catch {
      // ignore
    }
  }
}, HEARTBEAT_INTERVAL_MS);

wss.on('close', () => {
  clearInterval(heartbeatTimer);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Duelo de Ganryu WS] Server listening on port ${PORT} (paths: /ws, /health)`);
});
