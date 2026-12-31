import { DUELIST_PROFILES, DuelistId, getRivalId } from '../data/duelistProfiles';
import { DUELIST_UI_META, resolveUiAsset, UI_ICONS } from './uiAssets';

export interface CharacterSelectCallbacks {
  onPreviewChange: (id: DuelistId) => void;
  onConfirmDuelist: (id: DuelistId) => void;
  onBackToTitle: () => void;
}

export interface PvpSelectState {
  roomName: string;
  localName: string;
  rivalName: string;
  localDuelistId: DuelistId;
  rivalDuelistId: DuelistId;
  localReady: boolean;
  rivalReady: boolean;
}

/**
 * Bold Graphic 1v1 Duelist Selection Screen.
 * Supports both Solo (vs 4x HP AI Rival) and Online PvP (mirror matches allowed, dual Ready sync).
 */
export class CharacterSelectScreen {
  private readonly rootEl: HTMLElement;
  private readonly callbacks: CharacterSelectCallbacks;

  private readonly backBtn: HTMLButtonElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly vsNoteEl: HTMLElement;

  private readonly cardMusashi: HTMLButtonElement;
  private readonly cardKojirou: HTMLButtonElement;
  private readonly stampMusashi: HTMLElement;
  private readonly stampKojirou: HTMLElement;

  private readonly matchupPlayerEl: HTMLElement;
  private readonly matchupRivalEl: HTMLElement;

  private readonly dossierEl: HTMLElement;
  private readonly dossierNameEl: HTMLElement;
  private readonly dossierKanjiEl: HTMLElement;
  private readonly dossierClassEl: HTMLElement;
  private readonly dossierQuoteEl: HTMLElement;
  private readonly statSpeedBar: HTMLElement;
  private readonly statSpeedText: HTMLElement;
  private readonly statReachBar: HTMLElement;
  private readonly statReachText: HTMLElement;
  private readonly statPressureBar: HTMLElement;
  private readonly statPressureText: HTMLElement;

  private readonly kitComboTitle: HTMLElement;
  private readonly kitComboDesc: HTMLElement;
  private readonly kitParryTitle: HTMLElement;
  private readonly kitParryDesc: HTMLElement;
  private readonly kitSkillIcon: HTMLElement;
  private readonly kitSkillTitle: HTMLElement;
  private readonly kitSkillDesc: HTMLElement;
  private readonly kitNpIcon: HTMLElement;
  private readonly kitNpTitle: HTMLElement;
  private readonly kitNpDesc: HTMLElement;
  private readonly confirmBtn: HTMLButtonElement;

  private selectedId: DuelistId = 'musashi';
  private pvpState: PvpSelectState | null = null;
  private visible = false;

  constructor(container: HTMLElement, callbacks: CharacterSelectCallbacks) {
    this.callbacks = callbacks;
    this.rootEl = document.createElement('section');
    this.rootEl.className = 'screen-layer select-screen hidden';
    this.rootEl.setAttribute('aria-label', 'Seleção de Duelista 1v1');

    const mMeta = DUELIST_UI_META.musashi;
    const kMeta = DUELIST_UI_META.kojirou;
    const mProf = DUELIST_PROFILES.musashi;
    const kProf = DUELIST_PROFILES.kojirou;

    this.rootEl.innerHTML = `
      <div class="select-backdrop"></div>
      <div class="select-shell">
        <header class="select-header">
          <button type="button" class="graphic-btn btn-back" data-ref="backBtn">
            ← VOLTAR <span class="btn-mini-key">ESC</span>
          </button>

          <div class="select-title-wrap">
            <span class="select-eyebrow" data-ref="eyebrow">DUELO 1V1 · O NÃO ESCOLHIDO VIRA SEU OPONENTE</span>
            <h1 class="select-title">ESCOLHA SEU DUELISTA</h1>
          </div>

          <div class="matchup-pill">
            <span class="matchup-you" data-ref="matchupPlayer">MUSASHI</span>
            <span class="matchup-vs">VS</span>
            <span class="matchup-rival" data-ref="matchupRival">KOJIROU (IA)</span>
          </div>
        </header>

        <div class="select-cards-row">
          <button type="button" class="fighter-card theme-crimson is-selected" data-select="musashi">
            <div class="fighter-role-stamp stamp-player" data-ref="stampMusashi">★ SEU DUELISTA · JOGADOR</div>
            <div class="fighter-art-stage">
              <div class="fighter-halftone"></div>
              <img src="${resolveUiAsset(mMeta.heroImage)}" alt="${mProf.displayName}" class="fighter-hero-img hero-musashi" />
              <div class="fighter-kanji-bg">${mMeta.kanji}</div>
            </div>
            <div class="fighter-footer">
              <div class="fighter-meta-top">
                <span class="fighter-class">${mMeta.classTag}</span>
                <span class="fighter-weapon">${mMeta.weaponLabel}</span>
              </div>
              <div class="fighter-name">${mProf.displayName.toUpperCase()}</div>
              <div class="fighter-style-line">${mMeta.playstyle}</div>
            </div>
          </button>

          <div class="select-vs-center" aria-hidden="true">
            <div class="select-vs-badge">VS</div>
            <div class="select-vs-note" data-ref="vsNote">4x HP<br/>RIVAL IA</div>
          </div>

          <button type="button" class="fighter-card theme-violet is-rival" data-select="kojirou">
            <div class="fighter-role-stamp stamp-rival" data-ref="stampKojirou">OPONENTE IA · CHEFE (4x HP)</div>
            <div class="fighter-art-stage">
              <div class="fighter-halftone"></div>
              <img src="${resolveUiAsset(kMeta.heroImage)}" alt="${kProf.displayName}" class="fighter-hero-img hero-kojirou" />
              <div class="fighter-kanji-bg">${kMeta.kanji}</div>
            </div>
            <div class="fighter-footer">
              <div class="fighter-meta-top">
                <span class="fighter-class">${kMeta.classTag}</span>
                <span class="fighter-weapon">${kMeta.weaponLabel}</span>
              </div>
              <div class="fighter-name">${kProf.displayName.toUpperCase()}</div>
              <div class="fighter-style-line">${kMeta.playstyle}</div>
            </div>
          </button>
        </div>

        <div class="dossier-panel theme-crimson" data-ref="dossier">
          <div class="dossier-left">
            <div class="dossier-head">
              <span class="dossier-class" data-ref="dossierClass"></span>
              <span class="dossier-kanji" data-ref="dossierKanji"></span>
            </div>
            <h2 class="dossier-name" data-ref="dossierName"></h2>
            <p class="dossier-quote" data-ref="dossierQuote"></p>

            <div class="dossier-stats">
              <div class="dstat-row">
                <div class="dstat-label"><span>VELOCIDADE</span><span data-ref="statSpeedText"></span></div>
                <div class="dstat-track"><div class="dstat-fill" data-ref="statSpeedBar"></div></div>
              </div>
              <div class="dstat-row">
                <div class="dstat-label"><span>ALCANCE</span><span data-ref="statReachText"></span></div>
                <div class="dstat-track"><div class="dstat-fill" data-ref="statReachBar"></div></div>
              </div>
              <div class="dstat-row">
                <div class="dstat-label"><span>PRESSÃO</span><span data-ref="statPressureText"></span></div>
                <div class="dstat-track"><div class="dstat-fill" data-ref="statPressureBar"></div></div>
              </div>
            </div>
          </div>

          <div class="dossier-kit-grid">
            <div class="kit-card">
              <div class="kit-card-head">
                <span class="kit-icon">${UI_ICONS.attack}</span>
                <span class="keycap">LMB</span>
                <span class="kit-title" data-ref="kitComboTitle"></span>
              </div>
              <p class="kit-desc" data-ref="kitComboDesc"></p>
            </div>

            <div class="kit-card">
              <div class="kit-card-head">
                <span class="kit-icon">${UI_ICONS.parry}</span>
                <span class="keycap">RMB</span>
                <span class="kit-title" data-ref="kitParryTitle"></span>
              </div>
              <p class="kit-desc" data-ref="kitParryDesc"></p>
            </div>

            <div class="kit-card kit-card-skill">
              <div class="kit-card-head">
                <span class="kit-icon" data-ref="kitSkillIcon"></span>
                <span class="keycap">Q / E</span>
                <span class="kit-title" data-ref="kitSkillTitle"></span>
                <span class="kit-cost">-20 POST · 7.5s</span>
              </div>
              <p class="kit-desc" data-ref="kitSkillDesc"></p>
            </div>

            <div class="kit-card kit-card-np">
              <div class="kit-card-head">
                <span class="kit-icon" data-ref="kitNpIcon"></span>
                <span class="keycap keycap-np">R</span>
                <span class="kit-title" data-ref="kitNpTitle"></span>
                <span class="kit-cost kit-cost-np">1X · IMPARÁVEL</span>
              </div>
              <p class="kit-desc" data-ref="kitNpDesc"></p>
            </div>
          </div>
        </div>

        <footer class="select-footer">
          <div class="select-keys-hint">
            <span><b>A / D</b> ou <b>← / →</b> Alternar</span>
            <span><b>ENTER</b> Confirmar</span>
          </div>

          <button type="button" class="graphic-btn btn-cta btn-primary-gold" data-ref="confirmBtn">
            ENTRAR NA ARENA
            <span class="btn-key-hint">ENTER</span>
          </button>
        </footer>
      </div>
    `;

    container.appendChild(this.rootEl);

    this.backBtn = this.q('[data-ref="backBtn"]') as HTMLButtonElement;
    this.eyebrowEl = this.q('[data-ref="eyebrow"]');
    this.vsNoteEl = this.q('[data-ref="vsNote"]');

    this.cardMusashi = this.q('[data-select="musashi"]') as HTMLButtonElement;
    this.cardKojirou = this.q('[data-select="kojirou"]') as HTMLButtonElement;
    this.stampMusashi = this.q('[data-ref="stampMusashi"]');
    this.stampKojirou = this.q('[data-ref="stampKojirou"]');
    this.matchupPlayerEl = this.q('[data-ref="matchupPlayer"]');
    this.matchupRivalEl = this.q('[data-ref="matchupRival"]');

    this.dossierEl = this.q('[data-ref="dossier"]');
    this.dossierNameEl = this.q('[data-ref="dossierName"]');
    this.dossierKanjiEl = this.q('[data-ref="dossierKanji"]');
    this.dossierClassEl = this.q('[data-ref="dossierClass"]');
    this.dossierQuoteEl = this.q('[data-ref="dossierQuote"]');
    this.statSpeedBar = this.q('[data-ref="statSpeedBar"]');
    this.statSpeedText = this.q('[data-ref="statSpeedText"]');
    this.statReachBar = this.q('[data-ref="statReachBar"]');
    this.statReachText = this.q('[data-ref="statReachText"]');
    this.statPressureBar = this.q('[data-ref="statPressureBar"]');
    this.statPressureText = this.q('[data-ref="statPressureText"]');

    this.kitComboTitle = this.q('[data-ref="kitComboTitle"]');
    this.kitComboDesc = this.q('[data-ref="kitComboDesc"]');
    this.kitParryTitle = this.q('[data-ref="kitParryTitle"]');
    this.kitParryDesc = this.q('[data-ref="kitParryDesc"]');
    this.kitSkillIcon = this.q('[data-ref="kitSkillIcon"]');
    this.kitSkillTitle = this.q('[data-ref="kitSkillTitle"]');
    this.kitSkillDesc = this.q('[data-ref="kitSkillDesc"]');
    this.kitNpIcon = this.q('[data-ref="kitNpIcon"]');
    this.kitNpTitle = this.q('[data-ref="kitNpTitle"]');
    this.kitNpDesc = this.q('[data-ref="kitNpDesc"]');
    this.confirmBtn = this.q('[data-ref="confirmBtn"]') as HTMLButtonElement;

    this.cardMusashi.addEventListener('click', () => {
      this.select('musashi', true);
      this.cardMusashi.blur();
    });
    this.cardKojirou.addEventListener('click', () => {
      this.select('kojirou', true);
      this.cardKojirou.blur();
    });
    this.cardMusashi.addEventListener('dblclick', () => {
      this.select('musashi', true);
      this.callbacks.onConfirmDuelist('musashi');
    });
    this.cardKojirou.addEventListener('dblclick', () => {
      this.select('kojirou', true);
      this.callbacks.onConfirmDuelist('kojirou');
    });
    this.confirmBtn.addEventListener('click', () => {
      this.confirmBtn.blur();
      this.callbacks.onConfirmDuelist(this.selectedId);
    });
    this.backBtn.addEventListener('click', () => {
      this.backBtn.blur();
      this.callbacks.onBackToTitle();
    });

    this.renderSelection();
  }

  public show(initialId?: DuelistId): void {
    this.pvpState = null;
    if (initialId) {
      this.selectedId = initialId;
    }
    this.visible = true;
    this.renderSelection();
    this.rootEl.classList.remove('hidden');
  }

  public showPvp(state: PvpSelectState): void {
    this.pvpState = state;
    this.selectedId = state.localDuelistId;
    this.visible = true;
    this.renderSelection();
    this.rootEl.classList.remove('hidden');
  }

  public updatePvpState(state: PvpSelectState): void {
    this.pvpState = state;
    this.selectedId = state.localDuelistId;
    this.renderSelection();
  }

  public isPvpMode(): boolean {
    return this.pvpState !== null;
  }

  public hide(): void {
    this.visible = false;
    this.rootEl.classList.add('hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public getSelectedId(): DuelistId {
    return this.selectedId;
  }

  public select(id: DuelistId, notifyPreview = true): void {
    const changed = this.selectedId !== id;
    this.selectedId = id;
    if (this.pvpState && changed) {
      this.pvpState = {
        ...this.pvpState,
        localDuelistId: id,
        localReady: false,
      };
    }
    this.renderSelection();
    if (changed && notifyPreview) {
      this.callbacks.onPreviewChange(id);
    }
  }

  public toggleSelection(): void {
    this.select(getRivalId(this.selectedId), true);
  }

  private renderSelection(): void {
    const isMusashi = this.selectedId === 'musashi';
    const profile = DUELIST_PROFILES[this.selectedId];
    const meta = DUELIST_UI_META[this.selectedId];

    if (this.pvpState) {
      const pvp = this.pvpState;
      const rivalId = pvp.rivalDuelistId;
      const rivalProfile = DUELIST_PROFILES[rivalId];
      const localShort = profile.displayName.split(' ')[1].toUpperCase();
      const rivalShort = rivalProfile.displayName.split(' ')[1].toUpperCase();

      this.backBtn.innerHTML = '← SAIR DA SALA <span class="btn-mini-key">ESC</span>';
      this.eyebrowEl.textContent = `SALA: ${pvp.roomName.toUpperCase()} · PVP ONLINE (PERSONAGENS REPETIDOS LIBERADOS)`;
      this.vsNoteEl.innerHTML = 'PVP 1V1<br/>BALANCEADO';

      this.cardMusashi.classList.toggle('is-selected', isMusashi);
      this.cardMusashi.classList.toggle('is-rival', !isMusashi && rivalId === 'musashi');
      this.cardKojirou.classList.toggle('is-selected', !isMusashi);
      this.cardKojirou.classList.toggle('is-rival', isMusashi && rivalId === 'kojirou');

      this.applyPvpCardStamp('musashi', this.stampMusashi, pvp);
      this.applyPvpCardStamp('kojirou', this.stampKojirou, pvp);

      this.matchupPlayerEl.textContent = `${pvp.localName.toUpperCase()}: ${localShort}${
        pvp.localReady ? ' ✓' : ''
      }`;
      this.matchupRivalEl.textContent = `${pvp.rivalName.toUpperCase()}: ${rivalShort}${
        pvp.rivalReady ? ' ✓' : ' ...'
      }`;

      this.confirmBtn.classList.toggle('is-ready-locked', pvp.localReady);
      this.confirmBtn.innerHTML = pvp.localReady
        ? `✓ PRONTO · AGUARDANDO ${pvp.rivalName.toUpperCase()} <span class="btn-key-hint">CANCELAR</span>`
        : `PRONTO COMO ${localShort} <span class="btn-key-hint">ENTER</span>`;
    } else {
      const rivalProfile = DUELIST_PROFILES[getRivalId(this.selectedId)];

      this.backBtn.innerHTML = '← VOLTAR <span class="btn-mini-key">ESC</span>';
      this.eyebrowEl.textContent = 'DUELO 1V1 · O NÃO ESCOLHIDO VIRA SEU OPONENTE';
      this.vsNoteEl.innerHTML = '4x HP<br/>RIVAL IA';

      this.cardMusashi.classList.toggle('is-selected', isMusashi);
      this.cardMusashi.classList.toggle('is-rival', !isMusashi);
      this.cardKojirou.classList.toggle('is-selected', !isMusashi);
      this.cardKojirou.classList.toggle('is-rival', isMusashi);

      this.stampMusashi.textContent = isMusashi
        ? '★ SEU DUELISTA · JOGADOR'
        : 'OPONENTE IA · CHEFE (4x HP)';
      this.stampMusashi.className = `fighter-role-stamp ${isMusashi ? 'stamp-player' : 'stamp-rival'}`;

      this.stampKojirou.textContent = !isMusashi
        ? '★ SEU DUELISTA · JOGADOR'
        : 'OPONENTE IA · CHEFE (4x HP)';
      this.stampKojirou.className = `fighter-role-stamp ${!isMusashi ? 'stamp-player' : 'stamp-rival'}`;

      this.matchupPlayerEl.textContent = `VOCÊ: ${profile.displayName.split(' ')[1].toUpperCase()}`;
      this.matchupRivalEl.textContent = `RIVAL IA: ${rivalProfile.displayName.split(' ')[1].toUpperCase()}`;

      this.confirmBtn.classList.remove('is-ready-locked');
      this.confirmBtn.innerHTML = `
        DUELAR COMO ${profile.displayName.split(' ')[1].toUpperCase()}
        <span class="btn-key-hint">ENTER</span>
      `;
    }

    this.dossierEl.className = `dossier-panel theme-${meta.theme}`;
    this.dossierClassEl.textContent = meta.classTag;
    this.dossierKanjiEl.textContent = meta.kanji;
    this.dossierNameEl.textContent = profile.displayName.toUpperCase();
    this.dossierQuoteEl.textContent = meta.quote;

    this.statSpeedBar.style.width = `${meta.stats.speedPct}%`;
    this.statSpeedText.textContent = meta.stats.speedText;
    this.statReachBar.style.width = `${meta.stats.reachPct}%`;
    this.statReachText.textContent = meta.stats.reachText;
    this.statPressureBar.style.width = `${meta.stats.pressurePct}%`;
    this.statPressureText.textContent = meta.stats.pressureText;

    this.kitComboTitle.textContent = profile.comboName.toUpperCase();
    this.kitComboDesc.textContent = meta.kit.comboSummary;
    this.kitParryTitle.textContent = profile.parryName.toUpperCase();
    this.kitParryDesc.textContent = meta.kit.parrySummary;

    this.kitSkillIcon.innerHTML =
      profile.skill.kind === 'fifth_form' ? UI_ICONS.fifth_form : UI_ICONS.tsubame_kaze;
    this.kitSkillTitle.textContent = profile.skill.name.toUpperCase();
    this.kitSkillDesc.textContent = meta.kit.skillSummary;

    this.kitNpIcon.innerHTML =
      profile.noblePhantasm.kind === 'kurikara_tensho'
        ? UI_ICONS.kurikara_tensho
        : UI_ICONS.tsubame_gaeshi;
    this.kitNpTitle.textContent = profile.noblePhantasm.shortName;
    this.kitNpDesc.textContent = meta.kit.npSummary;
  }

  private applyPvpCardStamp(id: DuelistId, el: HTMLElement, pvp: PvpSelectState): void {
    const pickedByLocal = pvp.localDuelistId === id;
    const pickedByRival = pvp.rivalDuelistId === id;
    const hp = id === 'musashi' ? '270 HP' : '290 HP';

    if (pickedByLocal && pickedByRival) {
      el.textContent = `★ VOCÊ & ${pvp.rivalName.toUpperCase()} (ESPELHO · ${hp})`;
      el.className = 'fighter-role-stamp stamp-mirror';
    } else if (pickedByLocal) {
      el.textContent = pvp.localReady ? `✓ VOCÊ PRONTO · ${hp}` : `★ SUA ESCOLHA · ${hp}`;
      el.className = 'fighter-role-stamp stamp-player';
    } else if (pickedByRival) {
      el.textContent = pvp.rivalReady
        ? `✓ ${pvp.rivalName.toUpperCase()} PRONTO · ${hp}`
        : `RIVAL · ${pvp.rivalName.toUpperCase()} (${hp})`;
      el.className = 'fighter-role-stamp stamp-rival';
    } else {
      el.textContent = `DISPONÍVEL · ${hp}`;
      el.className = 'fighter-role-stamp stamp-open';
    }
  }

  private q(selector: string): HTMLElement {
    const el = this.rootEl.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing CharacterSelect element: ${selector}`);
    return el;
  }
}
