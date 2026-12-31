import { DUELIST_PROFILES, DuelistId, getRivalId } from '../data/duelistProfiles';
import { AudioManager, AudioPrefs } from '../core/AudioManager';
import { DUELIST_UI_META, resolveUiAsset } from './uiAssets';

export interface PauseOverlayCallbacks {
  onResume: () => void;
  onRestart: () => void;
  onChangeCharacter: () => void;
  onBackToTitle: () => void;
}

/**
 * Bold Graphic Pause Overlay triggered via ESC.
 * Displays active matchup, compact audio controls, quick control reference, and navigation actions.
 */
export class PauseOverlay {
  private readonly rootEl: HTMLElement;
  private readonly tagEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly playerRoleEl: HTMLElement;
  private readonly rivalRoleEl: HTMLElement;
  private readonly playerAvatarEl: HTMLImageElement;
  private readonly playerNameEl: HTMLElement;
  private readonly rivalAvatarEl: HTMLImageElement;
  private readonly rivalNameEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly sfxSlider: HTMLInputElement;
  private readonly sfxValueEl: HTMLElement;
  private readonly musicSlider: HTMLInputElement;
  private readonly musicValueEl: HTMLElement;
  private readonly ambSlider: HTMLInputElement;
  private readonly ambValueEl: HTMLElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly selectBtn: HTMLButtonElement;
  private readonly titleBtn: HTMLButtonElement;
  private visible = false;

  constructor(container: HTMLElement, audio: AudioManager, callbacks: PauseOverlayCallbacks) {
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'modal-overlay pause-overlay hidden';
    this.rootEl.setAttribute('role', 'dialog');
    this.rootEl.setAttribute('aria-modal', 'true');
    this.rootEl.setAttribute('aria-label', 'Duelo Pausado');

    this.rootEl.innerHTML = `
      <div class="modal-card pause-card">
        <div class="modal-tag" data-ref="tag">PAUSA · ESC</div>
        <h2 class="pause-title" data-ref="title">DUELO PAUSADO</h2>

        <div class="pause-matchup">
          <div class="pause-fighter">
            <img class="pause-avatar" data-ref="playerAvatar" alt="Seu duelista" />
            <div class="pause-fighter-copy">
              <span class="pause-role you" data-ref="playerRole">VOCÊ</span>
              <span class="pause-name" data-ref="playerName">MUSASHI</span>
            </div>
          </div>
          <span class="pause-vs">VS</span>
          <div class="pause-fighter rival">
            <div class="pause-fighter-copy right">
              <span class="pause-role rival" data-ref="rivalRole">RIVAL IA</span>
              <span class="pause-name" data-ref="rivalName">KOJIROU</span>
            </div>
            <img class="pause-avatar" data-ref="rivalAvatar" alt="Rival" />
          </div>
        </div>

        <div class="pause-audio-box">
          <div class="pause-audio-head">
            <span class="pause-audio-title">ÁUDIO</span>
            <button type="button" class="graphic-btn btn-audio-mute" data-ref="muteBtn">SOM LIGADO (M)</button>
          </div>
          <div class="pause-audio-sliders">
            <label class="audio-slider-row">
              <span>SFX</span>
              <input type="range" min="0" max="100" step="5" data-ref="sfxSlider" />
              <span class="audio-slider-val" data-ref="sfxVal">80%</span>
            </label>
            <label class="audio-slider-row">
              <span>MÚSICA</span>
              <input type="range" min="0" max="100" step="5" data-ref="musicSlider" />
              <span class="audio-slider-val" data-ref="musicVal">55%</span>
            </label>
            <label class="audio-slider-row">
              <span>AMBIENTE</span>
              <input type="range" min="0" max="100" step="5" data-ref="ambSlider" />
              <span class="audio-slider-val" data-ref="ambVal">36%</span>
            </label>
          </div>
        </div>

        <div class="modal-actions vertical">
          <button type="button" class="graphic-btn active" data-ref="resumeBtn">
            CONTINUAR DUELO <span class="btn-mini-key dark">ESC</span>
          </button>
          <button type="button" class="graphic-btn" data-ref="restartBtn">REINICIAR DUELO</button>
          <button type="button" class="graphic-btn" data-ref="selectBtn">TROCAR PERSONAGEM</button>
          <button type="button" class="graphic-btn btn-subtle" data-ref="titleBtn">TELA INICIAL</button>
        </div>

        <div class="pause-controls-strip">
          <span><b>WASD</b> Mover</span>
          <span><b>LMB</b> Combo</span>
          <span><b>RMB</b> Parry</span>
          <span><b>Q/E</b> Skill</span>
          <span><b>R</b> NP</span>
          <span><b>ESPAÇO</b> Esquiva</span>
          <span><b>M</b> Mudo</span>
        </div>
      </div>
    `;

    container.appendChild(this.rootEl);

    this.tagEl = this.rootEl.querySelector<HTMLElement>('[data-ref="tag"]')!;
    this.titleEl = this.rootEl.querySelector<HTMLElement>('[data-ref="title"]')!;
    this.playerRoleEl = this.rootEl.querySelector<HTMLElement>('[data-ref="playerRole"]')!;
    this.rivalRoleEl = this.rootEl.querySelector<HTMLElement>('[data-ref="rivalRole"]')!;
    this.playerAvatarEl = this.rootEl.querySelector<HTMLImageElement>('[data-ref="playerAvatar"]')!;
    this.playerNameEl = this.rootEl.querySelector<HTMLElement>('[data-ref="playerName"]')!;
    this.rivalAvatarEl = this.rootEl.querySelector<HTMLImageElement>('[data-ref="rivalAvatar"]')!;
    this.rivalNameEl = this.rootEl.querySelector<HTMLElement>('[data-ref="rivalName"]')!;
    this.muteBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="muteBtn"]')!;
    this.sfxSlider = this.rootEl.querySelector<HTMLInputElement>('[data-ref="sfxSlider"]')!;
    this.sfxValueEl = this.rootEl.querySelector<HTMLElement>('[data-ref="sfxVal"]')!;
    this.musicSlider = this.rootEl.querySelector<HTMLInputElement>('[data-ref="musicSlider"]')!;
    this.musicValueEl = this.rootEl.querySelector<HTMLElement>('[data-ref="musicVal"]')!;
    this.ambSlider = this.rootEl.querySelector<HTMLInputElement>('[data-ref="ambSlider"]')!;
    this.ambValueEl = this.rootEl.querySelector<HTMLElement>('[data-ref="ambVal"]')!;

    const resumeBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="resumeBtn"]')!;
    this.restartBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="restartBtn"]')!;
    this.selectBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="selectBtn"]')!;
    this.titleBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="titleBtn"]')!;

    this.syncAudioUi(audio.getPrefs());
    audio.onPrefsChange((prefs) => this.syncAudioUi(prefs));

    this.muteBtn.addEventListener('click', () => {
      this.muteBtn.blur();
      audio.unlock();
      const nowMuted = audio.toggleMute();
      if (!nowMuted) audio.playUiClick();
    });

    this.sfxSlider.addEventListener('input', () => {
      audio.unlock();
      audio.setSfxVolume(Number(this.sfxSlider.value) / 100);
    });
    this.sfxSlider.addEventListener('change', () => {
      audio.playUiSelect();
    });

    this.musicSlider.addEventListener('input', () => {
      audio.unlock();
      audio.setMusicVolume(Number(this.musicSlider.value) / 100);
    });

    this.ambSlider.addEventListener('input', () => {
      audio.unlock();
      audio.setAmbientVolume(Number(this.ambSlider.value) / 100);
    });

    resumeBtn.addEventListener('click', () => {
      resumeBtn.blur();
      callbacks.onResume();
    });
    this.restartBtn.addEventListener('click', () => {
      this.restartBtn.blur();
      callbacks.onRestart();
    });
    this.selectBtn.addEventListener('click', () => {
      this.selectBtn.blur();
      callbacks.onChangeCharacter();
    });
    this.titleBtn.addEventListener('click', () => {
      this.titleBtn.blur();
      callbacks.onBackToTitle();
    });
  }

  public show(playerId: DuelistId): void {
    const rivalId = getRivalId(playerId);
    this.tagEl.textContent = 'PAUSA · ESC';
    this.titleEl.textContent = 'DUELO PAUSADO';
    this.playerRoleEl.textContent = 'VOCÊ';
    this.rivalRoleEl.textContent = 'RIVAL IA';
    this.restartBtn.classList.remove('hidden');
    this.selectBtn.classList.remove('hidden');
    this.titleBtn.textContent = 'TELA INICIAL';

    this.playerAvatarEl.src = resolveUiAsset(DUELIST_UI_META[playerId].portraitImage);
    this.playerNameEl.textContent = DUELIST_PROFILES[playerId].displayName.toUpperCase();
    this.rivalAvatarEl.src = resolveUiAsset(DUELIST_UI_META[rivalId].portraitImage);
    this.rivalNameEl.textContent = DUELIST_PROFILES[rivalId].displayName.toUpperCase();

    this.visible = true;
    this.rootEl.classList.remove('hidden');
  }

  public showPvp(
    localId: DuelistId,
    rivalId: DuelistId,
    localName: string,
    rivalName: string
  ): void {
    this.tagEl.textContent = 'PVP ONLINE · COMBATE CONTINUA EM TEMPO REAL';
    this.titleEl.textContent = 'MENU DO DUELO';
    this.playerRoleEl.textContent = localName.toUpperCase();
    this.rivalRoleEl.textContent = rivalName.toUpperCase();
    this.restartBtn.classList.add('hidden');
    this.selectBtn.classList.add('hidden');
    this.titleBtn.textContent = 'DESISTIR E SAIR DA SALA';

    this.playerAvatarEl.src = resolveUiAsset(DUELIST_UI_META[localId].portraitImage);
    this.playerNameEl.textContent = DUELIST_PROFILES[localId].displayName.toUpperCase();
    this.rivalAvatarEl.src = resolveUiAsset(DUELIST_UI_META[rivalId].portraitImage);
    this.rivalNameEl.textContent = DUELIST_PROFILES[rivalId].displayName.toUpperCase();

    this.visible = true;
    this.rootEl.classList.remove('hidden');
  }

  public hide(): void {
    this.visible = false;
    this.rootEl.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  private syncAudioUi(prefs: AudioPrefs): void {
    const sfxPct = Math.round(prefs.sfxVolume * 100);
    const musicPct = Math.round(prefs.musicVolume * 100);
    const ambPct = Math.round(prefs.ambientVolume * 100);
    this.sfxSlider.value = String(sfxPct);
    this.sfxValueEl.textContent = `${sfxPct}%`;
    this.musicSlider.value = String(musicPct);
    this.musicValueEl.textContent = `${musicPct}%`;
    this.ambSlider.value = String(ambPct);
    this.ambValueEl.textContent = `${ambPct}%`;
    this.muteBtn.textContent = prefs.muted ? 'SOM MUDO (M)' : 'SOM LIGADO (M)';
    this.muteBtn.classList.toggle('is-muted', prefs.muted);
  }
}
