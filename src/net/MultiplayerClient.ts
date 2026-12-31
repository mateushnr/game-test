import { DuelistId } from '../data/duelistTypes';
import { DuelStats } from '../entities/CombatManager';
import {
  DuelOverPacket,
  DuelStartPayload,
  NetCombatEvent,
  NetP2InputPacket,
  NetStatePacket,
  PublicRoomSummary,
  RematchVote,
  RoomSeat,
  RoomStatePayload,
} from './protocol';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface MultiplayerClientHandlers {
  onStatusChange?: (status: ConnectionStatus) => void;
  onPingChange?: (rttMs: number | null) => void;
  onRoomList?: (rooms: PublicRoomSummary[]) => void;
  onRoomJoined?: (roomId: string, seat: RoomSeat) => void;
  onRoomState?: (room: RoomStatePayload) => void;
  onRoomClosed?: (reason: 'opponent_left' | 'opponent_disconnected', leaverName?: string) => void;
  onDuelStart?: (payload: DuelStartPayload) => void;
  onDuelOver?: (payload: DuelOverPacket) => void;
  onP2Input?: (packet: NetP2InputPacket) => void;
  onHostState?: (packet: NetStatePacket) => void;
  onHostEvents?: (events: NetCombatEvent[]) => void;
  onError?: (message: string) => void;
}

const PING_INTERVAL_MS = 4000;
const RECONNECT_DELAY_MS = 2500;

/**
 * Resolves the WebSocket URL automatically:
 * - Uses VITE_WS_URL if explicitly configured at build time
 * - Otherwise connects to wss://<host>/ws (CloudFront) or ws://<host>/ws (Vite local dev proxy)
 */
export function resolveWebSocketUrl(): string {
  const custom = import.meta.env.VITE_WS_URL as string | undefined;
  if (custom && custom.trim().length > 0) {
    return custom.trim();
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private shouldStayConnected = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;

  public clientId: string | null = null;
  public currentRoomId: string | null = null;
  public currentSeat: RoomSeat | null = null;
  public currentRoom: RoomStatePayload | null = null;
  public rttMs: number | null = null;
  public rooms: PublicRoomSummary[] = [];

  private readonly handlers: MultiplayerClientHandlers;

  constructor(handlers: MultiplayerClientHandlers) {
    this.handlers = handlers;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public connect(): void {
    this.shouldStayConnected = true;
    this.clearReconnectTimer();

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const url = resolveWebSocketUrl();
    this.setStatus('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      this.setStatus('connected');
      this.startPingLoop();
      this.send({ type: 'ping', ts: performance.now() });
    });

    socket.addEventListener('message', (evt) => {
      if (this.ws !== socket) return;
      if (typeof evt.data !== 'string') return;
      this.handleMessage(evt.data);
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPingLoop();
      this.rttMs = null;
      this.handlers.onPingChange?.(null);

      const wasInRoom = this.currentRoomId !== null;
      this.currentRoomId = null;
      this.currentSeat = null;
      this.currentRoom = null;
      this.setStatus('disconnected');

      if (wasInRoom) {
        this.handlers.onError?.('Conexão com o servidor foi interrompida.');
      }
      if (this.shouldStayConnected) {
        this.scheduleReconnect();
      }
    });

    socket.addEventListener('error', () => {
      // 'close' fires immediately after and handles cleanup/reconnect
    });
  }

  public disconnect(): void {
    this.shouldStayConnected = false;
    this.clearReconnectTimer();
    this.stopPingLoop();
    this.currentRoomId = null;
    this.currentSeat = null;
    this.currentRoom = null;
    this.rttMs = null;
    this.handlers.onPingChange?.(null);

    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    this.setStatus('disconnected');
  }

  public requestRoomList(): void {
    this.send({ type: 'list_rooms' });
  }

  public createRoom(roomName: string, playerName: string): void {
    this.send({ type: 'create_room', roomName, playerName });
  }

  public joinRoom(roomId: string, playerName: string): void {
    this.send({ type: 'join_room', roomId, playerName });
  }

  public leaveRoom(): void {
    if (this.currentRoomId) {
      this.send({ type: 'leave_room' });
    }
    this.currentRoomId = null;
    this.currentSeat = null;
    this.currentRoom = null;
  }

  public sendSelectDuelist(duelistId: DuelistId, ready?: boolean): void {
    const payload: Record<string, unknown> = { type: 'select_duelist', duelistId };
    if (typeof ready === 'boolean') {
      payload.ready = ready;
    }
    this.send(payload);
  }

  public sendP2Input(packet: NetP2InputPacket): void {
    this.send(packet);
  }

  public sendHostState(packet: NetStatePacket): void {
    this.send(packet);
  }

  public sendHostEvents(events: NetCombatEvent[]): void {
    if (events.length === 0) return;
    this.send({ type: 'net_events', events });
  }

  public sendDuelOver(winnerSeat: RoomSeat, stats: DuelStats): void {
    this.send({ type: 'duel_over', winnerSeat, stats });
  }

  public sendRematchVote(mode: RematchVote): void {
    this.send({ type: 'vote_rematch', mode });
  }

  private send(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // ignore transient send errors
    }
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    if (typeof type !== 'string') return;

    switch (type) {
      case 'welcome': {
        this.clientId = typeof msg.clientId === 'string' ? msg.clientId : null;
        if (Array.isArray(msg.rooms)) {
          this.rooms = msg.rooms as PublicRoomSummary[];
          this.handlers.onRoomList?.(this.rooms);
        }
        break;
      }

      case 'pong': {
        if (typeof msg.ts === 'number') {
          const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
          this.rttMs = rtt;
          this.handlers.onPingChange?.(rtt);
        }
        break;
      }

      case 'room_list': {
        if (Array.isArray(msg.rooms)) {
          this.rooms = msg.rooms as PublicRoomSummary[];
          this.handlers.onRoomList?.(this.rooms);
        }
        break;
      }

      case 'room_joined': {
        this.currentRoomId = typeof msg.roomId === 'string' ? msg.roomId : null;
        this.currentSeat = msg.seat === 'p1' || msg.seat === 'p2' ? msg.seat : null;
        if (this.currentRoomId && this.currentSeat) {
          this.handlers.onRoomJoined?.(this.currentRoomId, this.currentSeat);
        }
        break;
      }

      case 'room_state': {
        const room = msg.room as RoomStatePayload | undefined;
        if (room) {
          this.currentRoom = room;
          this.currentRoomId = room.id;
          this.handlers.onRoomState?.(room);
        }
        break;
      }

      case 'room_closed': {
        this.currentRoomId = null;
        this.currentSeat = null;
        this.currentRoom = null;
        const reason =
          msg.reason === 'opponent_disconnected' ? 'opponent_disconnected' : 'opponent_left';
        const leaverName = typeof msg.leaverName === 'string' ? msg.leaverName : undefined;
        this.handlers.onRoomClosed?.(reason, leaverName);
        break;
      }

      case 'duel_start': {
        this.handlers.onDuelStart?.(msg as unknown as DuelStartPayload);
        break;
      }

      case 'duel_over': {
        this.handlers.onDuelOver?.(msg as unknown as DuelOverPacket);
        break;
      }

      case 'p2_input': {
        this.handlers.onP2Input?.(msg as unknown as NetP2InputPacket);
        break;
      }

      case 'net_state': {
        this.handlers.onHostState?.(msg as unknown as NetStatePacket);
        break;
      }

      case 'net_events': {
        if (Array.isArray(msg.events)) {
          this.handlers.onHostEvents?.(msg.events as NetCombatEvent[]);
        }
        break;
      }

      case 'error': {
        const text = typeof msg.message === 'string' ? msg.message : 'Erro na comunicação online.';
        this.handlers.onError?.(text);
        break;
      }

      default:
        break;
    }
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.handlers.onStatusChange?.(next);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'ping', ts: performance.now() });
      }
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldStayConnected) {
        this.connect();
      }
    }, RECONNECT_DELAY_MS);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
