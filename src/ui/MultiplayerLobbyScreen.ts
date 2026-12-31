import { ConnectionStatus } from '../net/MultiplayerClient';
import { PublicRoomSummary, RoomStatePayload } from '../net/protocol';

export interface MultiplayerLobbyCallbacks {
  onBackToTitle: () => void;
  onCreateRoom: (roomName: string, playerName: string) => void;
  onJoinRoom: (roomId: string, playerName: string) => void;
  onCancelWaitingRoom: () => void;
  onRefreshRooms: () => void;
  onReconnect: () => void;
}

const NAME_STORAGE_KEY = 'ganryu_player_name_v1';

function loadDefaultPlayerName(): string {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim().length > 0) return saved.trim().slice(0, 20);
  } catch {
    // ignore storage errors
  }
  const num = Math.floor(10 + Math.random() * 89);
  return `Espadachim #${num}`;
}

function savePlayerName(name: string): void {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // ignore storage errors
  }
}

/**
 * Bold Graphic Online PvP Room Browser & Waiting Room.
 * Rooms are ephemeral (RAM-only on the WebSocket relay) and broadcast in real time to every visitor.
 */
export class MultiplayerLobbyScreen {
  private readonly rootEl: HTMLElement;
  private readonly callbacks: MultiplayerLobbyCallbacks;

  private readonly statusPillEl: HTMLElement;
  private readonly statusDotEl: HTMLElement;
  private readonly statusTextEl: HTMLElement;
  private readonly reconnectBtn: HTMLButtonElement;

  private readonly noticeBannerEl: HTMLElement;
  private readonly browserGridEl: HTMLElement;
  private readonly waitingPanelEl: HTMLElement;

  private readonly playerNameInput: HTMLInputElement;
  private readonly roomNameInput: HTMLInputElement;
  private readonly createBtn: HTMLButtonElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly roomsCountEl: HTMLElement;
  private readonly roomsListEl: HTMLElement;

  private readonly waitingRoomNameEl: HTMLElement;
  private readonly waitingHostNameEl: HTMLElement;
  private readonly cancelWaitBtn: HTMLButtonElement;

  private visible = false;
  private connectionStatus: ConnectionStatus = 'disconnected';
  private pingMs: number | null = null;
  private rooms: PublicRoomSummary[] = [];
  private waitingRoom: RoomStatePayload | null = null;
  private noticeTimer: number | null = null;

  constructor(container: HTMLElement, callbacks: MultiplayerLobbyCallbacks) {
    this.callbacks = callbacks;
    this.rootEl = document.createElement('section');
    this.rootEl.className = 'screen-layer lobby-screen hidden';
    this.rootEl.setAttribute('aria-label', 'Lobby Multiplayer Online');

    const defaultName = loadDefaultPlayerName();

    this.rootEl.innerHTML = `
      <div class="select-backdrop"></div>
      <div class="lobby-shell">
        <header class="select-header">
          <button type="button" class="graphic-btn btn-back" data-ref="backBtn">
            ← VOLTAR <span class="btn-mini-key">ESC</span>
          </button>

          <div class="select-title-wrap">
            <span class="select-eyebrow">PVP ONLINE EM TEMPO REAL · SEM CADASTRO · SALAS AO VIVO</span>
            <h1 class="select-title">ARENA DE GANRYU · SALAS</h1>
          </div>

          <div class="lobby-status-wrap">
            <div class="lobby-status-pill is-disconnected" data-ref="statusPill">
              <span class="status-dot" data-ref="statusDot"></span>
              <span data-ref="statusText">CONECTANDO...</span>
            </div>
            <button type="button" class="graphic-btn btn-mini-reconnect hidden" data-ref="reconnectBtn">
              RECONECTAR
            </button>
          </div>
        </header>

        <div class="lobby-notice hidden" data-ref="noticeBanner"></div>

        <div class="lobby-grid" data-ref="browserGrid">
          <div class="lobby-panel lobby-create-panel">
            <div class="lobby-panel-tag">SEU PERFIL &amp; NOVA SALA</div>
            <h2 class="lobby-panel-title">CRIAR SALA DE DUELO</h2>
            <p class="lobby-panel-desc">
              A sala criada aparece imediatamente para qualquer pessoa que abrir o site. Assim que um desafiante entrar, ambos escolhem seus personagens e o duelo começa!
            </p>

            <form class="lobby-form" data-ref="createForm">
              <label class="lobby-field">
                <span>SEU APELIDO</span>
                <input
                  type="text"
                  maxlength="20"
                  placeholder="Ex.: Miyamoto"
                  value="${this.escapeAttr(defaultName)}"
                  data-ref="playerNameInput"
                />
              </label>

              <label class="lobby-field">
                <span>NOME DA SALA (OPCIONAL)</span>
                <input
                  type="text"
                  maxlength="32"
                  placeholder="Ex.: Duelo sob o Luar"
                  data-ref="roomNameInput"
                />
              </label>

              <button type="submit" class="graphic-btn btn-cta btn-primary-gold lobby-create-btn" data-ref="createBtn">
                CRIAR SALA AGORA
              </button>
            </form>

            <div class="lobby-balance-card">
              <div class="lobby-balance-title">REGRAS PVP BALANCEADAS</div>
              <ul>
                <li><b>Musashi:</b> 270 HP · veloz · dano proporcional (0.88x)</li>
                <li><b>Kojirou:</b> 290 HP · longo alcance · dano proporcional (0.84x)</li>
                <li><b>Espelho liberado:</b> ambos podem escolher o mesmo personagem</li>
                <li><b>NP justo:</b> aviso igual (0.78s) e comeback aos 20% HP</li>
              </ul>
            </div>
          </div>

          <div class="lobby-panel lobby-rooms-panel">
            <div class="lobby-rooms-head">
              <div>
                <div class="lobby-panel-tag">DESAFIANTES AO VIVO</div>
                <h2 class="lobby-panel-title">
                  SALAS ABERTAS <span class="lobby-rooms-count" data-ref="roomsCount">0</span>
                </h2>
              </div>
              <button type="button" class="graphic-btn btn-refresh" data-ref="refreshBtn">
                ATUALIZAR
              </button>
            </div>

            <div class="lobby-rooms-list" data-ref="roomsList"></div>
          </div>
        </div>

        <div class="lobby-waiting-card hidden" data-ref="waitingPanel">
          <div class="modal-tag">SALA ABERTA · 1 / 2 JOGADORES</div>
          <h2 class="waiting-title" data-ref="waitingRoomName">SALA DE DUELO</h2>
          <p class="waiting-host-line">
            ANFITRIÃO: <b data-ref="waitingHostName">ESPADACHIM</b>
          </p>
          <div class="waiting-pulse-row">
            <span class="waiting-spinner" aria-hidden="true"></span>
            <span>AGUARDANDO OUTRO JOGADOR ENTRAR NA SALA...</span>
          </div>
          <p class="waiting-hint">
            Sua sala já está visível na lista pública para qualquer pessoa que abrir o site. Quando alguém clicar em <b>Entrar</b>, a seleção de personagens abrirá automaticamente!
          </p>
          <div class="modal-actions">
            <button type="button" class="graphic-btn btn-subtle" data-ref="cancelWaitBtn">
              CANCELAR SALA (ESC)
            </button>
          </div>
        </div>
      </div>
    `;

    container.appendChild(this.rootEl);

    this.statusPillEl = this.q('[data-ref="statusPill"]');
    this.statusDotEl = this.q('[data-ref="statusDot"]');
    this.statusTextEl = this.q('[data-ref="statusText"]');
    this.reconnectBtn = this.q('[data-ref="reconnectBtn"]') as HTMLButtonElement;
    this.noticeBannerEl = this.q('[data-ref="noticeBanner"]');
    this.browserGridEl = this.q('[data-ref="browserGrid"]');
    this.waitingPanelEl = this.q('[data-ref="waitingPanel"]');

    this.playerNameInput = this.q('[data-ref="playerNameInput"]') as HTMLInputElement;
    this.roomNameInput = this.q('[data-ref="roomNameInput"]') as HTMLInputElement;
    this.createBtn = this.q('[data-ref="createBtn"]') as HTMLButtonElement;
    this.refreshBtn = this.q('[data-ref="refreshBtn"]') as HTMLButtonElement;
    this.roomsCountEl = this.q('[data-ref="roomsCount"]');
    this.roomsListEl = this.q('[data-ref="roomsList"]');

    this.waitingRoomNameEl = this.q('[data-ref="waitingRoomName"]');
    this.waitingHostNameEl = this.q('[data-ref="waitingHostName"]');
    this.cancelWaitBtn = this.q('[data-ref="cancelWaitBtn"]') as HTMLButtonElement;

    const backBtn = this.q('[data-ref="backBtn"]') as HTMLButtonElement;
    const createForm = this.q('[data-ref="createForm"]') as HTMLFormElement;

    backBtn.addEventListener('click', () => {
      backBtn.blur();
      if (this.waitingRoom) {
        this.callbacks.onCancelWaitingRoom();
      } else {
        this.callbacks.onBackToTitle();
      }
    });

    this.reconnectBtn.addEventListener('click', () => {
      this.reconnectBtn.blur();
      this.callbacks.onReconnect();
    });

    this.refreshBtn.addEventListener('click', () => {
      this.refreshBtn.blur();
      this.callbacks.onRefreshRooms();
    });

    this.cancelWaitBtn.addEventListener('click', () => {
      this.cancelWaitBtn.blur();
      this.callbacks.onCancelWaitingRoom();
    });

    this.playerNameInput.addEventListener('input', () => {
      savePlayerName(this.getPlayerName());
    });

    createForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.connectionStatus !== 'connected') {
        this.showNotice('Conecte-se ao servidor antes de criar uma sala.', 'error');
        return;
      }
      const playerName = this.getPlayerName();
      savePlayerName(playerName);
      const roomName = this.roomNameInput.value.trim() || `Duelo de ${playerName}`;
      this.createBtn.blur();
      this.callbacks.onCreateRoom(roomName, playerName);
    });

    this.renderRooms();
    this.renderStatus();
  }

  public show(): void {
    this.visible = true;
    this.waitingRoom = null;
    this.syncWaitingView();
    this.rootEl.classList.remove('hidden');
  }

  public hide(): void {
    this.visible = false;
    this.rootEl.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public isTypingInInput(): boolean {
    const active = document.activeElement;
    return active === this.playerNameInput || active === this.roomNameInput;
  }

  public isInWaitingRoom(): boolean {
    return this.waitingRoom !== null;
  }

  public getPlayerName(): string {
    const raw = this.playerNameInput.value.trim().slice(0, 20);
    return raw.length > 0 ? raw : 'Espadachim';
  }

  public setConnectionStatus(status: ConnectionStatus): void {
    this.connectionStatus = status;
    if (status !== 'connected') {
      this.waitingRoom = null;
      this.syncWaitingView();
    }
    this.renderStatus();
    this.renderRooms();
  }

  public setPing(rttMs: number | null): void {
    this.pingMs = rttMs;
    this.renderStatus();
  }

  public setRooms(rooms: PublicRoomSummary[]): void {
    this.rooms = rooms;
    this.renderRooms();
  }

  public setWaitingRoom(room: RoomStatePayload | null): void {
    this.waitingRoom = room;
    if (room) {
      this.waitingRoomNameEl.textContent = room.name.toUpperCase();
      this.waitingHostNameEl.textContent = (room.p1?.name ?? this.getPlayerName()).toUpperCase();
    }
    this.syncWaitingView();
  }

  public showNotice(message: string, tone: 'info' | 'error' = 'info'): void {
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.noticeBannerEl.textContent = message;
    this.noticeBannerEl.className = `lobby-notice tone-${tone}`;
    this.noticeTimer = window.setTimeout(() => {
      this.noticeBannerEl.classList.add('hidden');
      this.noticeTimer = null;
    }, 5200);
  }

  public clearNotice(): void {
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.noticeBannerEl.classList.add('hidden');
  }

  private syncWaitingView(): void {
    const waiting = this.waitingRoom !== null;
    this.browserGridEl.classList.toggle('hidden', waiting);
    this.waitingPanelEl.classList.toggle('hidden', !waiting);
  }

  private renderStatus(): void {
    this.statusPillEl.className = `lobby-status-pill is-${this.connectionStatus}`;
    this.statusDotEl.className = `status-dot is-${this.connectionStatus}`;

    if (this.connectionStatus === 'connected') {
      this.statusTextEl.textContent =
        this.pingMs !== null ? `ONLINE · ${this.pingMs}ms` : 'ONLINE';
      this.reconnectBtn.classList.add('hidden');
      this.createBtn.disabled = false;
    } else if (this.connectionStatus === 'connecting') {
      this.statusTextEl.textContent = 'CONECTANDO...';
      this.reconnectBtn.classList.add('hidden');
      this.createBtn.disabled = true;
    } else {
      this.statusTextEl.textContent = 'SERVIDOR OFFLINE';
      this.reconnectBtn.classList.remove('hidden');
      this.createBtn.disabled = true;
    }
  }

  private renderRooms(): void {
    this.roomsCountEl.textContent = String(this.rooms.length);
    this.roomsListEl.innerHTML = '';

    if (this.connectionStatus !== 'connected') {
      this.roomsListEl.innerHTML = `
        <div class="lobby-empty">
          <div class="lobby-empty-title">${
            this.connectionStatus === 'connecting'
              ? 'CONECTANDO À ARENA ONLINE...'
              : 'SEM CONEXÃO COM O SERVIDOR DE SALAS'
          }</div>
          <p>${
            this.connectionStatus === 'connecting'
              ? 'Aguarde um instante enquanto buscamos as salas abertas.'
              : 'Verifique se o servidor WebSocket está rodando e clique em Reconectar.'
          }</p>
        </div>
      `;
      return;
    }

    if (this.rooms.length === 0) {
      this.roomsListEl.innerHTML = `
        <div class="lobby-empty">
          <div class="lobby-empty-title">NENHUMA SALA ABERTA NO MOMENTO</div>
          <p>Crie uma sala ao lado — ela aparecerá automaticamente aqui para qualquer pessoa que abrir o site!</p>
        </div>
      `;
      return;
    }

    for (const room of this.rooms) {
      const canJoin = room.phase === 'WAITING' && room.playerCount < 2;
      const phaseLabel =
        room.phase === 'WAITING'
          ? '1/2 AGUARDANDO'
          : room.phase === 'SELECT'
            ? '2/2 ESCOLHENDO'
            : room.phase === 'DUEL'
              ? '2/2 EM DUELO'
              : '2/2 RESULTADO';

      const card = document.createElement('div');
      card.className = `room-row ${canJoin ? 'is-open' : 'is-busy'}`;
      card.innerHTML = `
        <div class="room-row-info">
          <div class="room-row-top">
            <span class="room-row-name">${this.escapeHtml(room.name)}</span>
            <span class="room-row-badge ${canJoin ? 'badge-open' : 'badge-busy'}">${phaseLabel}</span>
          </div>
          <div class="room-row-players">
            <span>ANFITRIÃO: <b>${this.escapeHtml(room.hostName)}</b></span>
            ${
              room.guestName
                ? `<span>VS <b>${this.escapeHtml(room.guestName)}</b></span>`
                : '<span>· VAGA LIVRE</span>'
            }
          </div>
        </div>
        <button type="button" class="graphic-btn room-join-btn ${canJoin ? 'btn-primary-gold' : ''}" ${
          canJoin ? '' : 'disabled'
        }>
          ${canJoin ? 'ENTRAR' : 'CHEIA'}
        </button>
      `;

      const joinBtn = card.querySelector<HTMLButtonElement>('.room-join-btn');
      if (joinBtn && canJoin) {
        joinBtn.addEventListener('click', () => {
          joinBtn.blur();
          const playerName = this.getPlayerName();
          savePlayerName(playerName);
          this.callbacks.onJoinRoom(room.id, playerName);
        });
      }

      this.roomsListEl.appendChild(card);
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private escapeAttr(str: string): string {
    return this.escapeHtml(str).replace(/'/g, '&#39;');
  }

  private q(selector: string): HTMLElement {
    const el = this.rootEl.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing MultiplayerLobby element: ${selector}`);
    return el;
  }
}
