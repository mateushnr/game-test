import { DuelOutcome, DuelStats } from '../entities/CombatManager';
import { DuelistSnapshot } from '../entities/DuelistController';
import { RematchVote } from '../net/protocol';
import { DUELIST_UI_META, resolveUiAsset } from './uiAssets';

export interface EndScreenCallbacks {
  onRematch: () => void;
  onChangeCharacter: () => void;
  onBackToTitle: () => void;
}

/**
 * Bold Graphic Fate Victory / Defeat Result Screen.
 * Showcases winner portrait, Duel Grade (S/A/B/C), complete combat telemetry,
 * and immediate Rematch / Character Select / Title (or PvP Rematch Voting / Leave Room) navigation.
 */
export class EndScreen {
  private readonly rootEl: HTMLElement;
  private readonly cardEl: HTMLElement;
  private readonly tagEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly portraitEl: HTMLImageElement;
  private readonly portraitFrameEl: HTMLElement;
  private readonly gradeWrapEl: HTMLElement;
  private readonly gradeLetterEl: HTMLElement;
  private readonly gradeLabelEl: HTMLElement;
  private readonly noteEl: HTMLElement;

  private readonly statTimeEl: HTMLElement;
  private readonly statParriesEl: HTMLElement;
  private readonly statBreaksEl: HTMLElement;
  private readonly statHitsEl: HTMLElement;
  private readonly statDamageEl: HTMLElement;
  private readonly statHpEl: HTMLElement;
  private readonly npPlayerPillEl: HTMLElement;
  private readonly npAiPillEl: HTMLElement;
  private readonly rematchBannerEl: HTMLElement;

  private readonly rematchBtn: HTMLButtonElement;
  private readonly selectBtn: HTMLButtonElement;
  private readonly titleBtn: HTMLButtonElement;

  private visible = false;

  constructor(container: HTMLElement, callbacks: EndScreenCallbacks) {
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'modal-overlay end-overlay hidden';
    this.rootEl.setAttribute('role', 'dialog');
    this.rootEl.setAttribute('aria-modal', 'true');
    this.rootEl.setAttribute('aria-label', 'Resultado do Duelo');

    this.rootEl.innerHTML = `
      <div class="modal-card end-card" data-ref="card">
        <div class="end-banner-top">
          <div class="modal-tag" data-ref="tag">DUELO DE GANRYU</div>
          <div class="end-grade-stamp" data-ref="gradeWrap">
            <span class="grade-caption" data-ref="gradeLabel">GRAU</span>
            <span class="grade-letter" data-ref="gradeLetter">S</span>
          </div>
        </div>

        <div class="end-hero-row">
          <div class="end-portrait-frame" data-ref="portraitFrame">
            <img class="end-portrait-img" data-ref="portrait" alt="Retrato do duelista" />
          </div>

          <div class="end-headline">
            <h1 class="result-title" data-ref="title">VITÓRIA</h1>
            <p class="result-sub" data-ref="sub"></p>
            <p class="end-note" data-ref="note"></p>
          </div>
        </div>

        <div class="end-stats-grid">
          <div class="stat-box">
            <span class="stat-label">TEMPO</span>
            <span class="stat-value" data-ref="statTime">0:00</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">PARRYS</span>
            <span class="stat-value" data-ref="statParries">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">QUEBRAS</span>
            <span class="stat-value" data-ref="statBreaks">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">GOLPES</span>
            <span class="stat-value" data-ref="statHits">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">DANO TOTAL</span>
            <span class="stat-value" data-ref="statDamage">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">HP RESTANTE</span>
            <span class="stat-value" data-ref="statHp">130 / 130</span>
          </div>
        </div>

        <div class="end-np-row">
          <span class="end-np-pill" data-ref="npPlayerPill">SEU NP: NÃO USADO</span>
          <span class="end-np-pill" data-ref="npAiPill">NP RIVAL: NÃO USADO</span>
        </div>

        <div class="end-rematch-banner hidden" data-ref="rematchBanner"></div>

        <div class="modal-actions end-actions">
          <button type="button" class="graphic-btn btn-cta btn-primary-gold" data-ref="rematchBtn">
            REVANCHE <span class="btn-key-hint">ENTER</span>
          </button>
          <button type="button" class="graphic-btn" data-ref="selectBtn">TROCAR PERSONAGEM</button>
          <button type="button" class="graphic-btn btn-subtle" data-ref="titleBtn">TELA INICIAL</button>
        </div>
      </div>
    `;

    container.appendChild(this.rootEl);

    this.cardEl = this.q('[data-ref="card"]');
    this.tagEl = this.q('[data-ref="tag"]');
    this.titleEl = this.q('[data-ref="title"]');
    this.subEl = this.q('[data-ref="sub"]');
    this.portraitEl = this.q('[data-ref="portrait"]') as HTMLImageElement;
    this.portraitFrameEl = this.q('[data-ref="portraitFrame"]');
    this.gradeWrapEl = this.q('[data-ref="gradeWrap"]');
    this.gradeLetterEl = this.q('[data-ref="gradeLetter"]');
    this.gradeLabelEl = this.q('[data-ref="gradeLabel"]');
    this.noteEl = this.q('[data-ref="note"]');

    this.statTimeEl = this.q('[data-ref="statTime"]');
    this.statParriesEl = this.q('[data-ref="statParries"]');
    this.statBreaksEl = this.q('[data-ref="statBreaks"]');
    this.statHitsEl = this.q('[data-ref="statHits"]');
    this.statDamageEl = this.q('[data-ref="statDamage"]');
    this.statHpEl = this.q('[data-ref="statHp"]');
    this.npPlayerPillEl = this.q('[data-ref="npPlayerPill"]');
    this.npAiPillEl = this.q('[data-ref="npAiPill"]');
    this.rematchBannerEl = this.q('[data-ref="rematchBanner"]');

    this.rematchBtn = this.q('[data-ref="rematchBtn"]') as HTMLButtonElement;
    this.selectBtn = this.q('[data-ref="selectBtn"]') as HTMLButtonElement;
    this.titleBtn = this.q('[data-ref="titleBtn"]') as HTMLButtonElement;

    this.rematchBtn.addEventListener('click', () => {
      this.rematchBtn.blur();
      callbacks.onRematch();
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

  public show(outcome: DuelOutcome, player: DuelistSnapshot, ai: DuelistSnapshot, stats: DuelStats): void {
    this.rematchBannerEl.classList.add('hidden');
    this.rematchBtn.classList.remove('is-ready-locked');
    this.selectBtn.classList.remove('is-ready-locked');
    this.rematchBtn.innerHTML = 'REVANCHE <span class="btn-key-hint">ENTER</span>';
    this.selectBtn.textContent = 'TROCAR PERSONAGEM';
    this.titleBtn.textContent = 'TELA INICIAL';

    this.renderOutcome(outcome, player, ai, stats, null, null);
  }

  public showPvp(
    outcome: DuelOutcome,
    localSnap: DuelistSnapshot,
    rivalSnap: DuelistSnapshot,
    stats: DuelStats,
    localName: string,
    rivalName: string
  ): void {
    this.titleBtn.textContent = 'SAIR DA SALA';
    this.renderOutcome(outcome, localSnap, rivalSnap, stats, localName, rivalName);
    this.updatePvpRematch(null, null, rivalName);
  }

  public updatePvpRematch(
    localVote: RematchVote,
    rivalVote: RematchVote,
    rivalName: string
  ): void {
    const rivalUpper = rivalName.toUpperCase();

    this.rematchBtn.classList.toggle('is-ready-locked', localVote === 'same');
    this.selectBtn.classList.toggle('is-ready-locked', localVote === 'select');

    if (localVote === 'same') {
      this.rematchBtn.innerHTML = '✓ REVANCHE PEDIDA (1/2)';
    } else if (rivalVote === 'same') {
      this.rematchBtn.innerHTML = 'ACEITAR REVANCHE! <span class="btn-key-hint">ENTER</span>';
    } else {
      this.rematchBtn.innerHTML = 'PEDIR REVANCHE <span class="btn-key-hint">ENTER</span>';
    }

    if (localVote === 'select') {
      this.selectBtn.textContent = '✓ TROCAR PERSONAGEM (1/2)';
    } else if (rivalVote === 'select') {
      this.selectBtn.textContent = 'ACEITAR TROCA DE PERSONAGEM';
    } else {
      this.selectBtn.textContent = 'TROCAR PERSONAGEM';
    }

    if (rivalVote === 'same' && !localVote) {
      this.rematchBannerEl.textContent = `⚔ ${rivalUpper} PEDIU REVANCHE! CLIQUE EM ACEITAR REVANCHE OU SAIA DA SALA.`;
      this.rematchBannerEl.className = 'end-rematch-banner is-prompt';
    } else if (rivalVote === 'select' && !localVote) {
      this.rematchBannerEl.textContent = `⚔ ${rivalUpper} QUER REVANCHE TROCANDO PERSONAGENS!`;
      this.rematchBannerEl.className = 'end-rematch-banner is-prompt';
    } else if (localVote && !rivalVote) {
      this.rematchBannerEl.textContent = `AGUARDANDO ${rivalUpper} ACEITAR A REVANCHE (1/2)...`;
      this.rematchBannerEl.className = 'end-rematch-banner is-waiting';
    } else {
      this.rematchBannerEl.className = 'end-rematch-banner hidden';
    }
  }

  private renderOutcome(
    outcome: DuelOutcome,
    player: DuelistSnapshot,
    ai: DuelistSnapshot,
    stats: DuelStats,
    localName: string | null,
    rivalName: string | null
  ): void {
    const isVictory = outcome === 'VICTORY';
    const featuredId = isVictory ? player.profile.id : ai.profile.id;
    const featuredMeta = DUELIST_UI_META[featuredId];

    this.cardEl.className = `modal-card end-card ${isVictory ? 'is-victory' : 'is-defeat'} theme-${featuredMeta.theme}`;
    this.tagEl.textContent =
      localName !== null
        ? isVictory
          ? 'PVP ONLINE · ESPADA SUPREMA'
          : 'PVP ONLINE · LÂMINA QUEBRADA'
        : isVictory
          ? 'GANRYU · ESPADA SUPREMA'
          : 'GANRYU · LÂMINA QUEBRADA';
    this.titleEl.textContent = isVictory ? 'VITÓRIA' : 'DERROTA';
    this.titleEl.className = `result-title ${isVictory ? 'victory' : 'defeat'}`;

    this.portraitEl.src = resolveUiAsset(featuredMeta.portraitImage);
    this.portraitFrameEl.className = `end-portrait-frame theme-${featuredMeta.theme}`;

    if (isVictory) {
      this.subEl.textContent =
        localName && rivalName
          ? `${localName} (${player.profile.displayName}) venceu ${rivalName} (${ai.profile.displayName})!`
          : `${player.profile.displayName} superou ${ai.profile.displayName} no Pátio do Templo!`;
      this.noteEl.textContent = DUELIST_UI_META[player.profile.id].quote;

      const grade = this.computeVictoryGrade(player, stats);
      this.gradeLabelEl.textContent = 'GRAU';
      this.gradeLetterEl.textContent = grade;
      this.gradeWrapEl.className = `end-grade-stamp grade-${grade.toLowerCase()}`;
    } else {
      const rivalHpPct = Math.max(1, Math.ceil((ai.hp / Math.max(1, ai.maxHp)) * 100));
      this.subEl.textContent =
        rivalName
          ? `${rivalName} (${ai.profile.displayName}) prevaleceu com ${rivalHpPct}% de vida restante.`
          : `${ai.profile.displayName} prevaleceu com ${rivalHpPct}% de vida restante.`;
      this.noteEl.textContent = this.pickDefeatTip(stats);

      this.gradeLabelEl.textContent = 'RIVAL HP';
      this.gradeLetterEl.textContent = `${rivalHpPct}%`;
      this.gradeWrapEl.className = 'end-grade-stamp grade-defeat';
    }

    const mins = Math.floor(stats.elapsedSec / 60);
    const secs = Math.floor(stats.elapsedSec % 60);
    this.statTimeEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
    this.statParriesEl.textContent = `${stats.playerParries}`;
    this.statBreaksEl.textContent = `${stats.playerPostureBreaks}`;
    this.statHitsEl.textContent = `${stats.playerHitsLanded}`;
    this.statDamageEl.textContent = `${Math.round(stats.damageDealt)}`;
    this.statHpEl.textContent = `${Math.ceil(player.hp)} / ${player.maxHp}`;

    this.npPlayerPillEl.textContent = `SEU NP: ${stats.playerUsedNp ? 'LIBERADO' : 'NÃO USADO'}`;
    this.npPlayerPillEl.className = `end-np-pill ${stats.playerUsedNp ? 'used' : ''}`;

    this.npAiPillEl.textContent = `NP RIVAL: ${stats.aiUsedNp ? 'LIBERADO' : 'CONTIDO'}`;
    this.npAiPillEl.className = `end-np-pill ${stats.aiUsedNp ? 'rival-used' : ''}`;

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

  private computeVictoryGrade(player: DuelistSnapshot, stats: DuelStats): 'S' | 'A' | 'B' | 'C' {
    const hpRatio = player.hp / Math.max(1, player.maxHp);
    let score = 0;
    if (hpRatio >= 0.72) score += 3;
    else if (hpRatio >= 0.45) score += 2;
    else if (hpRatio >= 0.2) score += 1;

    if (stats.playerParries >= 3) score += 2;
    else if (stats.playerParries >= 1) score += 1;

    if (stats.playerPostureBreaks >= 2) score += 2;
    else if (stats.playerPostureBreaks >= 1) score += 1;

    if (stats.elapsedSec <= 55) score += 1;
    if (stats.aiPostureBreaks === 0) score += 1;

    if (score >= 7) return 'S';
    if (score >= 5) return 'A';
    if (score >= 3) return 'B';
    return 'C';
  }

  private pickDefeatTip(stats: DuelStats): string {
    if (stats.aiPostureBreaks >= 2) {
      return 'DICA: Evite spammar Parry (RMB) no vazio (-30 postura) — deixe a postura regenerar por 1.2s.';
    }
    if (stats.playerParries === 0) {
      return 'DICA: Acertar o Parry (RMB) no timing exato recupera +25 postura e enche +20% do Noble Phantasm!';
    }
    if (stats.aiUsedNp) {
      return 'DICA: O Noble Phantasm rival é IMPARÁVEL — use a Esquiva (ESPAÇO) para sair das faixas no chão.';
    }
    return 'DICA: Observe a Barra de Postura do chefe — pressione quando estiver baixa para causar 1.5s de Atordoamento!';
  }

  private q(selector: string): HTMLElement {
    const el = this.rootEl.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing EndScreen element: ${selector}`);
    return el;
  }
}
