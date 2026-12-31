import { NpCutInEvent } from '../entities/CombatManager';
import { preloadAllUiAssets, resolveUiAsset } from './uiAssets';

/**
 * Bold Graphic Ink Cartoon Fate Noble Phantasm Cut-In Overlay (~0.55s cinematic freeze).
 * Slams across the viewport with ink flash, speedlines, ceremonial kanji watermark, and Stage 1 cut-in art.
 */
export class NPCutInOverlay {
  private readonly rootEl: HTMLElement;
  private readonly artEl: HTMLImageElement;
  private readonly tagEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly ownerEl: HTMLElement;

  private remainingSec = 0;
  private totalDurationSec = 0.65;

  constructor(container: HTMLElement) {
    preloadAllUiAssets();

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'np-cutin-overlay hidden';
    this.rootEl.innerHTML = `
      <div class="np-cutin-backdrop"></div>
      <div class="np-cutin-flash"></div>
      <div class="np-cutin-band">
        <div class="np-cutin-art-wrap">
          <img class="np-cutin-art" data-ref="art" alt="Noble Phantasm Cut-In" />
          <div class="np-cutin-speedlines"></div>
          <div class="np-cutin-vignette"></div>
        </div>
        <div class="np-cutin-kanji-bg" aria-hidden="true">宝具</div>
        <div class="np-cutin-copy">
          <div class="np-cutin-meta-row">
            <span class="np-cutin-tag" data-ref="tag">NOBLE PHANTASM · JOGADOR</span>
            <span class="np-cutin-unblockable">IMPARÁVEL</span>
          </div>
          <div class="np-cutin-owner" data-ref="owner">MIYAMOTO MUSASHI</div>
          <div class="np-cutin-title" data-ref="title">RIKUDŌ GORIN — KURIKARA TENSHŌ</div>
          <div class="np-cutin-sub" data-ref="sub">SEIS REINOS, CINCO ANÉIS · CHAMA CELESTIAL DE KURIKARA</div>
        </div>
      </div>
    `;
    container.appendChild(this.rootEl);

    this.artEl = this.rootEl.querySelector<HTMLImageElement>('[data-ref="art"]')!;
    this.tagEl = this.rootEl.querySelector<HTMLElement>('[data-ref="tag"]')!;
    this.ownerEl = this.rootEl.querySelector<HTMLElement>('[data-ref="owner"]')!;
    this.titleEl = this.rootEl.querySelector<HTMLElement>('[data-ref="title"]')!;
    this.subEl = this.rootEl.querySelector<HTMLElement>('[data-ref="sub"]')!;
  }

  public trigger(evt: NpCutInEvent): void {
    this.artEl.src = resolveUiAsset(evt.np.cutInImage);
    this.tagEl.textContent =
      evt.ownerTag ??
      (evt.role === 'player' ? 'NOBLE PHANTASM · JOGADOR' : 'NOBLE PHANTASM · RIVAL IA');
    this.ownerEl.textContent = evt.duelistName.toUpperCase();
    this.titleEl.textContent = evt.np.name.toUpperCase();
    this.subEl.textContent = evt.np.subtitle;

    // Slight visual exit tail (+0.14s) after 0.55s combat freeze so transition back into action feels seamless
    this.totalDurationSec = evt.durationSec + 0.14;
    this.remainingSec = this.totalDurationSec;

    this.rootEl.className = `np-cutin-overlay theme-${evt.np.cutInTheme} role-${evt.role}`;
    // Force reflow to restart CSS slam-in keyframe cleanly on back-to-back NPs
    void this.rootEl.offsetWidth;
    this.rootEl.classList.add('active');
  }

  public update(dt: number): void {
    if (this.remainingSec <= 0) return;

    this.remainingSec = Math.max(0, this.remainingSec - dt);
    if (this.remainingSec <= 0.14 && !this.rootEl.classList.contains('exiting')) {
      this.rootEl.classList.add('exiting');
    }

    if (this.remainingSec <= 0) {
      this.clear();
    }
  }

  public clear(): void {
    this.remainingSec = 0;
    this.rootEl.className = 'np-cutin-overlay hidden';
  }
}
