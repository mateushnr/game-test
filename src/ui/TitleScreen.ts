import { DUELIST_UI_META, resolveUiAsset } from './uiAssets';

export interface TitleScreenCallbacks {
  onStartSelect: () => void;
  onOpenMultiplayer: () => void;
}

/**
 * Bold Graphic Fate Title Screen rendered over the live 3D moonlit Ganryu courtyard.
 * Features Musashi vs. Kojirou ink-slashed artwork panels, Solo & Online PvP CTAs, and a quick Combat Guide modal.
 */
export class TitleScreen {
  private readonly rootEl: HTMLElement;
  private readonly guideModalEl: HTMLElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly mpBtn: HTMLButtonElement;
  private visible = false;
  private guideOpen = false;

  constructor(container: HTMLElement, callbacks: TitleScreenCallbacks) {
    this.rootEl = document.createElement('section');
    this.rootEl.className = 'screen-layer title-screen hidden';
    this.rootEl.setAttribute('aria-label', 'Tela Inicial — Duelo de Ganryu');

    const musashiPortrait = resolveUiAsset(DUELIST_UI_META.musashi.portraitImage);
    const kojirouPortrait = resolveUiAsset(DUELIST_UI_META.kojirou.portraitImage);

    this.rootEl.innerHTML = `
      <div class="title-vignette"></div>
      <div class="title-halftone"></div>

      <div class="title-flank title-flank-left" aria-hidden="true">
        <div class="title-art-frame theme-crimson">
          <img src="${musashiPortrait}" alt="Miyamoto Musashi" class="title-flank-img" />
          <div class="title-flank-label">
            <span class="title-flank-kanji">${DUELIST_UI_META.musashi.kanji}</span>
            <span class="title-flank-name">MIYAMOTO MUSASHI</span>
          </div>
        </div>
      </div>

      <div class="title-flank title-flank-right" aria-hidden="true">
        <div class="title-art-frame theme-violet">
          <img src="${kojirouPortrait}" alt="Sasaki Kojirou" class="title-flank-img" />
          <div class="title-flank-label">
            <span class="title-flank-kanji">${DUELIST_UI_META.kojirou.kanji}</span>
            <span class="title-flank-name">SASAKI KOJIROU</span>
          </div>
        </div>
      </div>

      <div class="title-center">
        <div class="title-kicker-row">
          <span class="title-kanji-pill">巌流島の決闘</span>
          <span class="title-genre-pill">FATE 1V1 ACTION ARENA</span>
        </div>

        <h1 class="title-logo">
          <span class="title-logo-top">DUELO DE</span>
          <span class="title-logo-main">GANRYU</span>
        </h1>

        <div class="title-vs-ribbon">
          <span class="ribbon-musashi">NITEN ICHIRYŪ</span>
          <span class="ribbon-cross">VS</span>
          <span class="ribbon-kojirou">MONOHOSHIZAO</span>
        </div>

        <p class="title-tagline">
          Escolha seu espadachim sob o luar do templo. Domine a <b>Postura</b>, acerte o <b>Parry</b> e libere seu <b>Noble Phantasm</b>.
        </p>

        <div class="title-actions">
          <button type="button" class="graphic-btn btn-cta btn-primary-gold" data-ref="startBtn">
            DUELO SOLO (IA)
            <span class="btn-key-hint">ENTER</span>
          </button>
          <button type="button" class="graphic-btn btn-cta btn-multiplayer-crimson" data-ref="mpBtn">
            MULTIPLAYER ONLINE
            <span class="btn-key-hint">PVP</span>
          </button>
          <button type="button" class="graphic-btn btn-cta btn-secondary-ink" data-ref="guideBtn">
            GUIA DE COMBATE
          </button>
        </div>

        <div class="title-pillars">
          <span><b>1V1 SIMÉTRICO</b> · Musashi ou Kojirou</span>
          <span><b>PVP ONLINE</b> · Salas Abertas &amp; Balanceado</span>
          <span><b>NP IMPARÁVEL</b> · 1x por Batalha</span>
        </div>
      </div>

      <div class="modal-overlay hidden" data-ref="guideModal">
        <div class="modal-card guide-card">
          <div class="modal-tag">GUIA DE COMBATE · GANRYU</div>
          <h2 class="guide-title">REGRAS DO DUELO DE ESPADAS</h2>

          <div class="guide-columns">
            <div class="guide-block">
              <h3>CONTROLES</h3>
              <ul class="guide-list">
                <li><span class="keycap">WASD</span> Mover em 8 direções</li>
                <li><span class="keycap">MOUSE</span> Mirar no chão da arena</li>
                <li><span class="keycap">LMB</span> Combo de 3 hits (pouca postura)</li>
                <li><span class="keycap">RMB</span> Parry (aparar no timing exato)</li>
                <li><span class="keycap">Q / E</span> Skill Padrão (-20 postura · 7.5s)</li>
                <li><span class="keycap">ESPAÇO</span> Esquiva com i-frames (-8 postura)</li>
                <li><span class="keycap keycap-np">R</span> Noble Phantasm (1x · Imparável)</li>
                <li><span class="keycap">ESC</span> Pausar / Menu</li>
              </ul>
            </div>

            <div class="guide-block">
              <h3>SISTEMA DE DUELO</h3>
              <div class="guide-rule">
                <b>BARRA DE POSTURA (0 → 100)</b>
                <p>Zerar a postura causa <em>Atordoamento (1.5s)</em>. Observe a postura do rival para punir a quebra!</p>
              </div>
              <div class="guide-rule">
                <b>PARRY DE ALTO RISCO (RMB)</b>
                <p>Acertar anula 100% do dano, recupera <b>+25 postura</b>, drena <b>-22</b> do rival e gera <b>+20% NP</b>. Errar custa <b>-30 postura</b>!</p>
              </div>
              <div class="guide-rule">
                <b>NOBLE PHANTASM (1X · IMPARÁVEL)</b>
                <p>Carrega em combate (ou em vida crítica). <b>Não pode ser aparado</b> — esquive da zona telegrafada!</p>
              </div>
              <div class="guide-rule">
                <b>MULTIPLAYER PVP BALANCEADO</b>
                <p>Salas ao vivo sem cadastro: Musashi (<b>270 HP</b>) e Kojirou (<b>290 HP</b>) com dano e tempos proporcionais. Personagens repetidos liberados!</p>
              </div>
            </div>
          </div>

          <div class="modal-actions">
            <button type="button" class="graphic-btn active" data-ref="closeGuideBtn">ENTENDIDO (ESC)</button>
          </div>
        </div>
      </div>
    `;

    container.appendChild(this.rootEl);

    this.startBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="startBtn"]')!;
    this.mpBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="mpBtn"]')!;
    const guideBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="guideBtn"]')!;
    const closeGuideBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-ref="closeGuideBtn"]')!;
    this.guideModalEl = this.rootEl.querySelector<HTMLElement>('[data-ref="guideModal"]')!;

    this.startBtn.addEventListener('click', () => {
      this.startBtn.blur();
      callbacks.onStartSelect();
    });
    this.mpBtn.addEventListener('click', () => {
      this.mpBtn.blur();
      callbacks.onOpenMultiplayer();
    });
    guideBtn.addEventListener('click', () => {
      guideBtn.blur();
      this.setGuideOpen(true);
    });
    closeGuideBtn.addEventListener('click', () => {
      closeGuideBtn.blur();
      this.setGuideOpen(false);
    });
    this.guideModalEl.addEventListener('click', (e) => {
      if (e.target === this.guideModalEl) {
        this.setGuideOpen(false);
      }
    });
  }

  public show(): void {
    this.visible = true;
    this.setGuideOpen(false);
    this.rootEl.classList.remove('hidden');
  }

  public hide(): void {
    this.visible = false;
    this.setGuideOpen(false);
    this.rootEl.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public isGuideOpen(): boolean {
    return this.guideOpen;
  }

  public setGuideOpen(open: boolean): void {
    this.guideOpen = open;
    this.guideModalEl.classList.toggle('hidden', !open);
  }
}
