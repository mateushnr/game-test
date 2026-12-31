import { DuelistId } from '../data/duelistProfiles';
import { DuelistSnapshot } from '../entities/DuelistController';
import { DUELIST_UI_META, resolveUiAsset, UI_ICONS } from './uiAssets';

interface FighterHudRefs {
  rootEl: HTMLElement;
  portraitFrameEl: HTMLElement;
  portraitEl: HTMLImageElement;
  hpTrackEl: HTMLElement;
  hpTrailEl: HTMLElement;
  hpFillEl: HTMLElement;
  postureTrackEl: HTMLElement;
  postureFillEl: HTMLElement;
  skillTileEl: HTMLElement;
  skillIconEl: HTMLElement;
  skillVeilEl: HTMLElement;
  skillTimerEl: HTMLElement;
  npTileEl: HTMLElement;
  npIconEl: HTMLElement;
}

interface FighterHudState {
  activeId: DuelistId | null;
  trailPct: number;
  lastHp: number;
  hitPulse: number;
  skillShakeTimer: number;
  npShakeTimer: number;
}

/**
 * Ultra-Clean Symmetric Bold Graphic Combat HUD:
 * Displays ONLY for both Player (top-left) and Enemy (top-right, mirrored):
 * - Character Portrait
 * - HP Bar (with smooth damage trail)
 * - Posture Bar
 * - Skill Cooldown Icon
 * - Noble Phantasm Icon (dark when not ready / sealed, vividly highlighted when ready)
 */
export class DuelHud {
  private readonly layerEl: HTMLElement;
  private readonly playerRefs: FighterHudRefs;
  private readonly aiRefs: FighterHudRefs;
  private readonly pvpMetaBarEl: HTMLElement;
  private readonly pvpLocalNameEl: HTMLElement;
  private readonly pvpRivalNameEl: HTMLElement;
  private readonly pvpPingEl: HTMLElement;

  private readonly playerState: FighterHudState = {
    activeId: null,
    trailPct: 100,
    lastHp: 130,
    hitPulse: 0,
    skillShakeTimer: 0,
    npShakeTimer: 0,
  };

  private readonly aiState: FighterHudState = {
    activeId: null,
    trailPct: 100,
    lastHp: 520,
    hitPulse: 0,
    skillShakeTimer: 0,
    npShakeTimer: 0,
  };

  constructor(container: HTMLElement) {
    this.layerEl = document.createElement('div');
    this.layerEl.className = 'combat-hud hidden';

    this.layerEl.innerHTML = `
      ${this.buildFighterMarkup('player')}
      <div class="hud-pvp-center hidden" data-ref="pvpMetaBar">
        <span class="hud-pvp-name is-you" data-ref="pvpLocalName">VOCÊ</span>
        <span class="hud-pvp-ping" data-ref="pvpPing">PVP</span>
        <span class="hud-pvp-name is-rival" data-ref="pvpRivalName">RIVAL</span>
      </div>
      ${this.buildFighterMarkup('ai')}
    `;

    container.appendChild(this.layerEl);

    this.playerRefs = this.bindFighterRefs('player');
    this.aiRefs = this.bindFighterRefs('ai');
    this.pvpMetaBarEl = this.q('[data-ref="pvpMetaBar"]');
    this.pvpLocalNameEl = this.q('[data-ref="pvpLocalName"]');
    this.pvpRivalNameEl = this.q('[data-ref="pvpRivalName"]');
    this.pvpPingEl = this.q('[data-ref="pvpPing"]');
  }

  public setVisible(visible: boolean): void {
    this.layerEl.classList.toggle('hidden', !visible);
  }

  public setPvpMeta(localName: string, rivalName: string, rttMs: number | null): void {
    this.pvpLocalNameEl.textContent = `● ${localName.toUpperCase()}`;
    this.pvpRivalNameEl.textContent = `${rivalName.toUpperCase()} ●`;
    this.setPing(rttMs);
    this.pvpMetaBarEl.classList.remove('hidden');
  }

  public clearPvpMeta(): void {
    this.pvpMetaBarEl.classList.add('hidden');
  }

  public setPing(rttMs: number | null): void {
    this.pvpPingEl.textContent = rttMs !== null ? `PVP · ${rttMs}ms` : 'PVP ONLINE';
  }

  public pulsePostureWarning(actionName: string): void {
    const lower = actionName.toLowerCase();
    // Subtle shake feedback on Skill tile (or Posture track for basic/dash)
    if (!lower.includes('esquiva') && !lower.includes('dash')) {
      this.playerState.skillShakeTimer = 0.42;
      this.restartClass(this.playerRefs.skillTileEl, 'tile-shake');
    } else {
      this.restartClass(this.playerRefs.postureTrackEl, 'tile-shake');
    }
  }

  public pulseNpUnavailable(): void {
    this.playerState.npShakeTimer = 0.42;
    this.restartClass(this.playerRefs.npTileEl, 'tile-shake');
  }

  public resetForDuel(playerMaxHp = 130, aiMaxHp = 520): void {
    this.resetFighterState(this.playerState, this.playerRefs, playerMaxHp);
    this.resetFighterState(this.aiState, this.aiRefs, aiMaxHp);
  }

  public update(dt: number, player: DuelistSnapshot, ai: DuelistSnapshot): void {
    this.updateFighter(dt, player, this.playerRefs, this.playerState, false);
    this.updateFighter(dt, ai, this.aiRefs, this.aiState, true);
  }

  private buildFighterMarkup(side: 'player' | 'ai'): string {
    const sideCls = side === 'player' ? 'hud-side-player' : 'hud-side-enemy';
    return `
      <div class="hud-fighter ${sideCls}" data-side="${side}">
        <div class="hud-portrait" data-ref="${side}-portraitFrame">
          <img class="hud-portrait-photo" data-ref="${side}-portrait" alt="" />
        </div>

        <div class="hud-meters">
          <div class="hud-bar-track hud-hp-track" data-ref="${side}-hpTrack">
            <div class="hud-hp-trail" data-ref="${side}-hpTrail"></div>
            <div class="hud-hp-fill" data-ref="${side}-hpFill"></div>
          </div>

          <div class="hud-bar-track hud-posture-track" data-ref="${side}-postureTrack">
            <div class="hud-posture-fill" data-ref="${side}-postureFill"></div>
          </div>

          <div class="hud-icons-row">
            <div class="hud-icon-tile hud-skill-tile" data-ref="${side}-skillTile">
              <div class="hud-icon-svg" data-ref="${side}-skillIcon"></div>
              <div class="hud-cd-veil" data-ref="${side}-skillVeil"></div>
              <span class="hud-cd-timer hidden" data-ref="${side}-skillTimer"></span>
            </div>

            <div class="hud-icon-tile hud-np-tile is-dark" data-ref="${side}-npTile">
              <div class="hud-icon-svg" data-ref="${side}-npIcon"></div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private bindFighterRefs(side: 'player' | 'ai'): FighterHudRefs {
    return {
      rootEl: this.q(`[data-side="${side}"]`),
      portraitFrameEl: this.q(`[data-ref="${side}-portraitFrame"]`),
      portraitEl: this.q(`[data-ref="${side}-portrait"]`) as HTMLImageElement,
      hpTrackEl: this.q(`[data-ref="${side}-hpTrack"]`),
      hpTrailEl: this.q(`[data-ref="${side}-hpTrail"]`),
      hpFillEl: this.q(`[data-ref="${side}-hpFill"]`),
      postureTrackEl: this.q(`[data-ref="${side}-postureTrack"]`),
      postureFillEl: this.q(`[data-ref="${side}-postureFill"]`),
      skillTileEl: this.q(`[data-ref="${side}-skillTile"]`),
      skillIconEl: this.q(`[data-ref="${side}-skillIcon"]`),
      skillVeilEl: this.q(`[data-ref="${side}-skillVeil"]`),
      skillTimerEl: this.q(`[data-ref="${side}-skillTimer"]`),
      npTileEl: this.q(`[data-ref="${side}-npTile"]`),
      npIconEl: this.q(`[data-ref="${side}-npIcon"]`),
    };
  }

  private resetFighterState(
    st: FighterHudState,
    refs: FighterHudRefs,
    maxHp: number
  ): void {
    st.trailPct = 100;
    st.lastHp = maxHp;
    st.hitPulse = 0;
    st.skillShakeTimer = 0;
    st.npShakeTimer = 0;
    refs.skillTileEl.classList.remove('tile-shake');
    refs.npTileEl.classList.remove('tile-shake');
    refs.postureTrackEl.classList.remove('tile-shake');
  }

  private updateFighter(
    dt: number,
    snap: DuelistSnapshot,
    refs: FighterHudRefs,
    st: FighterHudState,
    isEnemy: boolean
  ): void {
    // Sync portrait & character-specific icons only when fighter identity changes
    if (st.activeId !== snap.profile.id) {
      st.activeId = snap.profile.id;
      const meta = DUELIST_UI_META[snap.profile.id];
      refs.portraitEl.src = resolveUiAsset(meta.portraitImage);
      refs.portraitEl.alt = snap.profile.displayName;
      refs.rootEl.classList.toggle('theme-crimson', meta.theme === 'crimson');
      refs.rootEl.classList.toggle('theme-violet', meta.theme === 'violet');
      refs.skillIconEl.innerHTML =
        snap.profile.skill.kind === 'fifth_form' ? UI_ICONS.fifth_form : UI_ICONS.tsubame_kaze;
      refs.npIconEl.innerHTML =
        snap.profile.noblePhantasm.kind === 'kurikara_tensho'
          ? UI_ICONS.kurikara_tensho
          : UI_ICONS.tsubame_gaeshi;
    }

    // Hit flash & shake decay
    if (snap.hp < st.lastHp - 0.1) {
      st.hitPulse = 0.25;
    }
    st.lastHp = snap.hp;
    if (st.hitPulse > 0) st.hitPulse = Math.max(0, st.hitPulse - dt);

    if (st.skillShakeTimer > 0) {
      st.skillShakeTimer = Math.max(0, st.skillShakeTimer - dt);
      if (st.skillShakeTimer <= 0) refs.skillTileEl.classList.remove('tile-shake');
    }
    if (st.npShakeTimer > 0) {
      st.npShakeTimer = Math.max(0, st.npShakeTimer - dt);
      if (st.npShakeTimer <= 0) refs.npTileEl.classList.remove('tile-shake');
    }

    // Portrait reactive border states
    refs.portraitFrameEl.classList.toggle('is-hit', st.hitPulse > 0);
    refs.portraitFrameEl.classList.toggle(
      'is-parry',
      snap.state === 'PARRY_SUCCESS' || snap.counterWindowRemaining > 0
    );
    refs.portraitFrameEl.classList.toggle('is-stagger', snap.isStaggered);

    // HP Bar + Smooth Damage Trail
    const hpPct = Math.max(0, Math.min(100, (snap.hp / Math.max(1, snap.maxHp)) * 100));
    const trailSpeed = isEnemy ? 28 : 36;
    st.trailPct = st.trailPct > hpPct ? Math.max(hpPct, st.trailPct - dt * trailSpeed) : hpPct;
    refs.hpFillEl.style.width = `${hpPct.toFixed(1)}%`;
    refs.hpTrailEl.style.width = `${st.trailPct.toFixed(1)}%`;
    refs.hpTrackEl.classList.toggle('is-danger', !isEnemy && hpPct > 0 && hpPct <= 30);

    // Posture Bar
    const posturePct = Math.max(
      0,
      Math.min(100, (snap.posture / Math.max(1, snap.maxPosture)) * 100)
    );
    const postureLow = !snap.isStaggered && posturePct <= 30;
    refs.postureFillEl.style.width = `${posturePct.toFixed(1)}%`;
    refs.postureTrackEl.classList.toggle('is-staggered', snap.isStaggered);
    refs.postureTrackEl.classList.toggle('is-low', postureLow);
    refs.postureTrackEl.classList.toggle('is-regen', snap.isRegeneratingPosture && !snap.isStaggered);

    // Skill Cooldown Tile
    const skill = snap.profile.skill;
    const skillOffCd = snap.skillCooldownRemaining <= 0;
    const canAffordSkill = !snap.isStaggered && snap.posture >= skill.postureCost;
    const cdRatio = skillOffCd
      ? 0
      : Math.max(0, Math.min(1, snap.skillCooldownRemaining / Math.max(0.01, snap.skillCooldownTotal)));

    refs.skillVeilEl.style.height = `${(cdRatio * 100).toFixed(1)}%`;
    refs.skillTileEl.classList.toggle('is-cooling', !skillOffCd);
    refs.skillTileEl.classList.toggle('is-low-posture', skillOffCd && !canAffordSkill);
    refs.skillTileEl.classList.toggle('is-buff-active', snap.fifthFormRemaining > 0);

    if (!skillOffCd) {
      refs.skillTimerEl.textContent =
        snap.skillCooldownRemaining >= 1
          ? Math.ceil(snap.skillCooldownRemaining).toString()
          : snap.skillCooldownRemaining.toFixed(1);
      refs.skillTimerEl.classList.remove('hidden');
    } else {
      refs.skillTimerEl.classList.add('hidden');
    }

    // Noble Phantasm Tile: Dark when not ready / sealed, vividly highlighted when ready / casting
    const npReady = snap.npStatus === 'READY' || snap.npStatus === 'CASTING';
    const npSealed = snap.npStatus === 'SEALED';
    refs.npTileEl.classList.toggle('is-ready', npReady);
    refs.npTileEl.classList.toggle('is-sealed', npSealed);
    refs.npTileEl.classList.toggle('is-dark', !npReady);
  }

  private restartClass(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  private q(selector: string): HTMLElement {
    const el = this.layerEl.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing HUD element: ${selector}`);
    return el;
  }
}
