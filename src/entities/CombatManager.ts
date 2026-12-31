import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';
import { COMBAT_CONSTANTS } from '../data/combatConstants';
import {
  DUELIST_PROFILES,
  DuelistId,
  DuelistRole,
  getRivalId,
  NoblePhantasmSpec,
  TsubameGaeshiNpData,
} from '../data/duelistProfiles';
import {
  DuelistActionEvent,
  DuelistController,
  DuelistInputFrame,
  DuelistSnapshot,
} from './DuelistController';
import { DuelistAI } from './DuelistAI';
import {
  ActiveStrike,
  PendingEchoStrike,
  PendingNpStrike,
  testHitbox,
  testProjectileHit,
  WindSlashProjectile,
} from './Hitbox';
import { ActionFeedbackVfx } from '../vfx/ActionFeedbackVfx';
import { GroundTelegraphManager } from '../vfx/GroundTelegraph';
import { SlashVfxTheme, SwordSlashVfx } from '../vfx/SwordSlashVfx';
import { NPVisuals } from '../vfx/NPVisuals';
import { AudioManager } from '../core/AudioManager';
import {
  NetCombatEvent,
  NetP2InputPacket,
  NetProjectileState,
  NetStatePacket,
} from '../net/protocol';

export type DuelOutcome = 'FIGHTING' | 'VICTORY' | 'DEFEAT';
export type CombatMode = 'solo' | 'pvp_host' | 'pvp_guest';

export interface DuelStats {
  elapsedSec: number;
  playerParries: number;
  aiParries: number;
  playerPostureBreaks: number; // times P1 broke P2 posture
  aiPostureBreaks: number; // times P2 broke P1 posture
  playerHitsLanded: number;
  aiHitsLanded: number;
  damageDealt: number;
  aiDamageDealt: number;
  playerUsedNp: boolean;
  aiUsedNp: boolean;
}

export interface NpCutInEvent {
  role: DuelistRole;
  duelistId: DuelistId;
  duelistName: string;
  np: NoblePhantasmSpec;
  durationSec: number;
  ownerTag?: string;
}

export interface CombatManagerHooks {
  onHitstop: (durationSec: number) => void;
  onCameraShake: (intensity: number, durationSec: number) => void;
  onDramaticZoom: (zoomMultiplier: number, durationSec: number, focusWorldPoint?: THREE.Vector3) => void;
  onNpCutIn: (event: NpCutInEvent) => void;
  onFreezePetals: (durationSec: number) => void;
  onPostureInsufficient?: (actionName: string, required: number) => void;
  onNpUnavailable?: () => void;
}

const PLAYER_SPAWN = new THREE.Vector3(0, 0, 4.6);
const AI_SPAWN = new THREE.Vector3(0, 0, -4.6);
const PVP_LOCAL_RING_COLOR = 0x59d5ff;
const PVP_RIVAL_RING_COLOR = 0xff455a;
const REMOTE_INPUT_BUFFER_SEC = 0.16;

interface RemoteVisualProjectile {
  mesh: THREE.Group;
  targetPos: THREE.Vector3;
  facing: number;
}

/**
 * Orchestrates symmetric 1v1 combat for both Solo (Player vs AI) and Online PvP (Host/Guest):
 * - Melee & Fifth Form echo hitboxes, Tsubame Kaze wind-slash projectiles
 * - Full Parry resolution (+25 defender / -22 attacker / recoil / stagger / Kojirou pushback)
 * - Noble Phantasm gauge, 0.55s cut-in freeze, Musashi Kurikara (4 waves) & Kojirou Tsubame Gaeshi (3 cuts)
 * - Ground telegraphs, slash/NP VFX, SFX audio, hitstop, body separation, and Victory/Defeat state
 */
export class CombatManager {
  public readonly player: DuelistController;
  public readonly ai: DuelistController;

  private readonly scene: THREE.Scene;
  private readonly aiBrain = new DuelistAI();
  private readonly feedbackVfx: ActionFeedbackVfx;
  private readonly telegraphs: GroundTelegraphManager;
  private readonly slashVfx: SwordSlashVfx;
  private readonly npVisuals: NPVisuals;
  private readonly audio: AudioManager;
  private readonly hooks: CombatManagerHooks;

  private mode: CombatMode = 'solo';
  private localRole: DuelistRole = 'player';
  private outgoingNetEvents: NetCombatEvent[] = [];
  private netStateSeq = 0;

  // Remote P2 input state + short press latch buffers (used on Host in pvp_host mode)
  private readonly remoteMoveDir = new THREE.Vector3();
  private readonly remoteAimPoint = new THREE.Vector3(0, 0, 4.6);
  private remoteHasAim = false;
  private remoteAttackBuf = 0;
  private remoteSkillBuf = 0;
  private remoteNpBuf = 0;
  private remoteDashBuf = 0;
  private remoteParryBuf = 0;

  // Visual-only projectiles synchronized from Host (used on Guest in pvp_guest mode)
  private readonly remoteProjectiles = new Map<number, RemoteVisualProjectile>();

  private readonly activeStrikes: ActiveStrike[] = [];
  private readonly pendingEchoes: PendingEchoStrike[] = [];
  private readonly pendingNpStrikes: PendingNpStrike[] = [];
  private readonly projectiles: WindSlashProjectile[] = [];
  private nextStrikeId = 1;

  private npCutInFreezeRemaining = 0;
  private outcome: DuelOutcome = 'FIGHTING';
  private stats: DuelStats = this.createFreshStats();

  constructor(
    scene: THREE.Scene,
    initialPlayerDuelist: DuelistId,
    feedbackVfx: ActionFeedbackVfx,
    telegraphs: GroundTelegraphManager,
    slashVfx: SwordSlashVfx,
    npVisuals: NPVisuals,
    audio: AudioManager,
    hooks: CombatManagerHooks
  ) {
    this.scene = scene;
    this.feedbackVfx = feedbackVfx;
    this.telegraphs = telegraphs;
    this.slashVfx = slashVfx;
    this.npVisuals = npVisuals;
    this.audio = audio;
    this.hooks = hooks;

    this.player = new DuelistController(
      scene,
      initialPlayerDuelist,
      'player',
      PLAYER_SPAWN,
      Math.PI, // face North (-Z) toward AI / P2
      (evt) => this.handleDuelistEvent(evt)
    );

    this.ai = new DuelistController(
      scene,
      getRivalId(initialPlayerDuelist),
      'ai',
      AI_SPAWN,
      0, // face South (+Z) toward Player / P1
      (evt) => this.handleDuelistEvent(evt)
    );
  }

  public get combatMode(): CombatMode {
    return this.mode;
  }

  public get isPvp(): boolean {
    return this.mode !== 'solo';
  }

  public get localController(): DuelistController {
    return this.localRole === 'player' ? this.player : this.ai;
  }

  public get rivalController(): DuelistController {
    return this.localRole === 'player' ? this.ai : this.player;
  }

  public get duelOutcome(): DuelOutcome {
    return this.outcome;
  }

  public getLocalOutcome(): DuelOutcome {
    if (this.outcome === 'FIGHTING' || this.localRole === 'player') {
      return this.outcome;
    }
    return this.outcome === 'VICTORY' ? 'DEFEAT' : 'VICTORY';
  }

  public get duelStats(): DuelStats {
    return this.stats;
  }

  public getLocalDuelStats(): DuelStats {
    if (this.localRole === 'player') {
      return this.stats;
    }
    return {
      elapsedSec: this.stats.elapsedSec,
      playerParries: this.stats.aiParries,
      aiParries: this.stats.playerParries,
      playerPostureBreaks: this.stats.aiPostureBreaks,
      aiPostureBreaks: this.stats.playerPostureBreaks,
      playerHitsLanded: this.stats.aiHitsLanded,
      aiHitsLanded: this.stats.playerHitsLanded,
      damageDealt: this.stats.aiDamageDealt,
      aiDamageDealt: this.stats.damageDealt,
      playerUsedNp: this.stats.aiUsedNp,
      aiUsedNp: this.stats.playerUsedNp,
    };
  }

  public get playerDuelistId(): DuelistId {
    return this.player.duelistId;
  }

  public get isInNpCutIn(): boolean {
    return this.npCutInFreezeRemaining > 0;
  }

  public getSnapshots(): { player: DuelistSnapshot; ai: DuelistSnapshot } {
    return {
      player: this.player.getSnapshot(),
      ai: this.ai.getSnapshot(),
    };
  }

  public getLocalAndRivalSnapshots(): { local: DuelistSnapshot; rival: DuelistSnapshot } {
    return {
      local: this.localController.getSnapshot(),
      rival: this.rivalController.getSnapshot(),
    };
  }

  public resetDuel(playerDuelistId: DuelistId = this.player.duelistId): void {
    this.mode = 'solo';
    this.localRole = 'player';
    this.clearAllCombatState();

    this.player.setTeamRing(null);
    this.ai.setTeamRing(null);

    const aiDuelistId = getRivalId(playerDuelistId);
    this.player.resetForDuel(playerDuelistId, PLAYER_SPAWN, Math.PI, 'solo');
    this.ai.resetForDuel(aiDuelistId, AI_SPAWN, 0, 'solo');
    this.aiBrain.reset();

    this.outcome = 'FIGHTING';
    this.stats = this.createFreshStats();
  }

  public resetPvpDuel(
    mode: 'pvp_host' | 'pvp_guest',
    p1DuelistId: DuelistId,
    p2DuelistId: DuelistId
  ): void {
    this.mode = mode;
    this.localRole = mode === 'pvp_host' ? 'player' : 'ai';
    this.clearAllCombatState();

    // Subtle ground rings make mirror matches (Musashi vs Musashi / Kojirou vs Kojirou) instantly clear
    this.player.setTeamRing(this.localRole === 'player' ? PVP_LOCAL_RING_COLOR : PVP_RIVAL_RING_COLOR);
    this.ai.setTeamRing(this.localRole === 'ai' ? PVP_LOCAL_RING_COLOR : PVP_RIVAL_RING_COLOR);

    this.player.resetForDuel(p1DuelistId, PLAYER_SPAWN, Math.PI, 'pvp');
    this.ai.resetForDuel(p2DuelistId, AI_SPAWN, 0, 'pvp');
    this.aiBrain.reset();

    this.outcome = 'FIGHTING';
    this.stats = this.createFreshStats();
  }

  public setShowcaseDuelists(p1DuelistId: DuelistId, p2DuelistId: DuelistId): void {
    this.clearAllCombatState();
    this.player.setTeamRing(null);
    this.ai.setTeamRing(null);
    this.player.resetForDuel(p1DuelistId, PLAYER_SPAWN, Math.PI, 'pvp');
    this.ai.resetForDuel(p2DuelistId, AI_SPAWN, 0, 'pvp');
  }

  public setRemoteP2Input(packet: NetP2InputPacket): void {
    this.remoteMoveDir.set(packet.mx, 0, packet.mz);
    if (this.remoteMoveDir.lengthSq() > 1) {
      this.remoteMoveDir.normalize();
    }
    this.remoteAimPoint.set(packet.ax, 0, packet.az);
    this.remoteHasAim = packet.hasAim;

    if (packet.atk) this.remoteAttackBuf = REMOTE_INPUT_BUFFER_SEC;
    if (packet.skl) this.remoteSkillBuf = REMOTE_INPUT_BUFFER_SEC;
    if (packet.np) this.remoteNpBuf = REMOTE_INPUT_BUFFER_SEC;
    if (packet.dsh) this.remoteDashBuf = REMOTE_INPUT_BUFFER_SEC;
    if (packet.pry) this.remoteParryBuf = REMOTE_INPUT_BUFFER_SEC;
  }

  public consumeOutgoingNetEvents(): NetCombatEvent[] {
    if (this.outgoingNetEvents.length === 0) return [];
    const batch = this.outgoingNetEvents;
    this.outgoingNetEvents = [];
    return batch;
  }

  public exportHostStatePacket(): NetStatePacket {
    const projectiles: NetProjectileState[] = this.projectiles.map((p) => ({
      id: p.id,
      attackerRole: p.attackerRole,
      x: Math.round(p.position.x * 1000) / 1000,
      z: Math.round(p.position.z * 1000) / 1000,
      facing: Math.round(p.facingAngle * 1000) / 1000,
      width: p.width,
      slashColor: p.slashColor,
      slashCoreColor: p.slashCoreColor,
    }));

    return {
      type: 'net_state',
      seq: ++this.netStateSeq,
      p1: this.player.exportNetState(),
      p2: this.ai.exportNetState(),
      projectiles,
      npCutInFreezeRem: Math.round(this.npCutInFreezeRemaining * 1000) / 1000,
      outcome: this.outcome,
      stats: { ...this.stats },
    };
  }

  public applyHostState(packet: NetStatePacket): void {
    if (this.mode !== 'pvp_guest') return;
    this.player.applyNetState(packet.p1, false);
    this.ai.applyNetState(packet.p2, false);
    this.npCutInFreezeRemaining = packet.npCutInFreezeRem;
    this.outcome = packet.outcome;
    this.stats = { ...packet.stats };

    // Sync visual wind-slash projectiles cleanly by id
    const seenIds = new Set<number>();
    for (const p of packet.projectiles) {
      seenIds.add(p.id);
      const existing = this.remoteProjectiles.get(p.id);
      if (existing) {
        existing.targetPos.set(p.x, 1.05, p.z);
        existing.facing = p.facing;
      } else {
        const mesh = this.slashVfx.createWindSlashMesh(p.width, p.slashColor, p.slashCoreColor);
        mesh.position.set(p.x, 1.05, p.z);
        mesh.rotation.y = p.facing;
        this.scene.add(mesh);
        this.remoteProjectiles.set(p.id, {
          mesh,
          targetPos: new THREE.Vector3(p.x, 1.05, p.z),
          facing: p.facing,
        });
      }
    }

    for (const [id, entry] of this.remoteProjectiles.entries()) {
      if (!seenIds.has(id)) {
        this.scene.remove(entry.mesh);
        this.slashVfx.disposeGroup(entry.mesh);
        this.remoteProjectiles.delete(id);
      }
    }
  }

  public applyHostEvents(events: NetCombatEvent[]): void {
    if (this.mode !== 'pvp_guest') return;
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();

    for (const evt of events) {
      switch (evt.kind) {
        case 'dash_start':
          pos.set(evt.x, 0, evt.z);
          dir.set(evt.dx, 0, evt.dz);
          this.feedbackVfx.spawnDashBurst(pos, dir, evt.color);
          this.audio.playDash();
          break;

        case 'attack_windup':
          if (evt.role !== this.localRole || evt.isFinisher) {
            this.audio.playWindupCue(evt.duelistId, evt.isFinisher);
          }
          break;

        case 'slash':
          pos.set(evt.originX, 0, evt.originZ);
          this.slashVfx.spawnSlash({
            origin: pos,
            facingAngle: evt.facing,
            hitbox: evt.hitbox,
            swingDir: evt.swingDir,
            color: evt.color,
            coreColor: evt.coreColor,
            theme: evt.theme,
            isEcho: evt.isEcho,
            height: evt.height,
          });
          this.audio.playSlash(evt.theme, evt.isFinisher, evt.isEcho);
          break;

        case 'skill_windup':
          this.audio.playWindupCue(evt.duelistId, true);
          break;

        case 'fifth_form_activate':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnRingPulse(pos, 0xff5a36, 1.45, 0.28);
          this.audio.playFifthFormActivate();
          break;

        case 'tsubame_wave_sfx':
          this.audio.playTsubameKazeWave(evt.waveIndex);
          if (evt.waveIndex === 0) {
            pos.set(evt.x, 0, evt.z);
            this.feedbackVfx.spawnRingPulse(pos, 0x9b87f5, 1.35, 0.24);
          }
          break;

        case 'np_ready':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnRingPulse(pos, evt.color, 2.0, 0.36);
          this.audio.playNpReady(evt.lowHp);
          if (evt.lowHp) {
            this.hooks.onCameraShake(0.28, 0.24);
          }
          break;

        case 'np_activate': {
          const profile = DUELIST_PROFILES[evt.duelistId];
          const np = profile.noblePhantasm;
          pos.set(evt.x, 0, evt.z);

          this.telegraphs.cancelByOwner(evt.role);
          this.npCutInFreezeRemaining = COMBAT_CONSTANTS.np.cutInFreezeSec;
          this.audio.playNpCutIn(evt.duelistId);
          this.hooks.onNpCutIn({
            role: evt.role,
            duelistId: evt.duelistId,
            duelistName: profile.displayName,
            np,
            durationSec: COMBAT_CONSTANTS.np.cutInFreezeSec,
            ownerTag: evt.role === this.localRole ? 'NOBLE PHANTASM · VOCÊ' : 'NOBLE PHANTASM · RIVAL',
          });
          this.hooks.onDramaticZoom(
            COMBAT_CONSTANTS.np.cutInZoomMultiplier,
            COMBAT_CONSTANTS.np.cutInZoomHoldSec,
            pos.clone()
          );
          this.hooks.onCameraShake(0.24, 0.28);
          this.feedbackVfx.spawnRingPulse(pos, np.primaryColor, 2.4, 0.4);

          if (np.kind === 'kurikara_tensho') {
            this.npVisuals.spawnKurikaraManifest(
              pos,
              evt.facing,
              evt.windupSec + np.activeDurationSec + 0.6
            );
            this.telegraphs.spawnTelegraph({
              ownerRole: evt.role,
              origin: pos,
              facingAngle: evt.facing,
              hitbox: {
                shape: 'rect',
                range: np.laneRange,
                width: np.laneWidth,
                forwardOffset: np.forwardOffset,
              },
              durationSec: evt.windupSec,
              color: np.primaryColor,
              unblockable: true,
              trackRatio: 0,
            });
          } else {
            this.hooks.onFreezePetals(np.petalFreezeDurationSec);
            this.audio.freezeAmbience(np.petalFreezeDurationSec);
            this.npVisuals.spawnTsubameCageManifest(
              pos,
              evt.facing,
              np,
              evt.windupSec + np.activeDurationSec + 0.35
            );
            const lanes = this.computeTsubameLanes(pos, evt.facing, np);
            for (const lane of lanes) {
              this.telegraphs.spawnTelegraph({
                ownerRole: evt.role,
                origin: lane.origin,
                facingAngle: lane.angle,
                hitbox: {
                  shape: 'rect',
                  range: np.laneLength,
                  width: np.laneWidth,
                  forwardOffset: 0,
                },
                durationSec: evt.windupSec,
                color: np.primaryColor,
                unblockable: true,
                trackRatio: 0,
              });
            }
          }
          break;
        }

        case 'np_kurikara_wave': {
          const np = DUELIST_PROFILES.musashi.noblePhantasm;
          if (np.kind === 'kurikara_tensho') {
            pos.set(evt.x, 0, evt.z);
            this.npVisuals.spawnKurikaraWave(pos, evt.facing, np, evt.waveIdx);
            this.audio.playKurikaraWave(evt.waveIdx, evt.isFinal);
            this.hooks.onCameraShake(evt.isFinal ? 0.52 : 0.28, 0.22);
          }
          break;
        }

        case 'np_tsubame_cut': {
          const np = DUELIST_PROFILES.kojirou.noblePhantasm;
          if (np.kind === 'tsubame_gaeshi') {
            pos.set(evt.x, 0, evt.z);
            this.npVisuals.spawnTsubameDimensionalSlash(
              pos,
              evt.angle,
              np.laneLength,
              np.laneWidth,
              np.primaryColor,
              np.coreColor,
              evt.cutIdx
            );
            this.audio.playTsubameGaeshiCut(evt.cutIdx);
            this.hooks.onCameraShake(0.42, 0.24);
          }
          break;
        }

        case 'parry_start':
          if (evt.role === this.localRole) {
            this.audio.playParryStart();
          }
          break;

        case 'parry_success':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnParrySuccessBurst(pos, evt.color);
          this.audio.playParrySuccess(evt.duelistId);
          this.hooks.onHitstop(COMBAT_CONSTANTS.parry.successHitstopSec);
          this.hooks.onCameraShake(0.36, 0.24);
          break;

        case 'parry_whiff':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnRingPulse(pos, 0xc92a3e, 1.9, 0.26);
          this.audio.playParryWhiff();
          break;

        case 'stagger_break':
          pos.set(evt.x, 0, evt.z);
          this.telegraphs.cancelByOwner(evt.role);
          this.feedbackVfx.spawnStaggerBreakBurst(pos);
          this.audio.playStaggerBreak();
          this.hooks.onHitstop(0.11);
          this.hooks.onCameraShake(0.45, 0.3);
          break;

        case 'stagger_recover':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnRingPulse(pos, 0x59d5ff, 2.2, 0.3);
          this.audio.playStaggerRecover();
          break;

        case 'iframe_dodge':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnRingPulse(pos, 0x7dd3fc, 2.4, 0.3);
          this.audio.playPerfectDodge();
          break;

        case 'hit_impact':
          pos.set(evt.x, 0, evt.z);
          this.feedbackVfx.spawnHitImpact(pos, evt.color, evt.heavy);
          this.audio.playHit(evt.heavy, evt.isNp);
          this.hooks.onHitstop(evt.hitstopSec);
          this.hooks.onCameraShake(evt.heavy ? 0.32 : 0.16, evt.heavy ? 0.2 : 0.12);
          break;

        case 'posture_insufficient':
          if (evt.role === this.localRole) {
            this.audio.playPostureInsufficient();
            this.hooks.onPostureInsufficient?.(evt.actionName, evt.required);
          }
          break;

        case 'np_unavailable':
          if (evt.role === this.localRole) {
            this.audio.playPostureInsufficient();
            this.hooks.onNpUnavailable?.();
          }
          break;

        case 'cancel_telegraphs':
          this.telegraphs.cancelByOwner(evt.role);
          break;

        case 'defeated':
          pos.set(evt.x, 0, evt.z);
          this.telegraphs.clearAll();
          this.npCutInFreezeRemaining = 0;
          this.audio.playDefeatFinisher();
          this.hooks.onHitstop(0.18);
          this.hooks.onCameraShake(0.55, 0.42);
          this.hooks.onDramaticZoom(0.76, 0.9, pos.clone());
          break;
      }
    }
  }

  public updateRemoteGuest(dt: number): void {
    if (dt <= 0) return;

    if (this.npCutInFreezeRemaining > 0) {
      this.npCutInFreezeRemaining = Math.max(0, this.npCutInFreezeRemaining - dt);
      this.npVisuals.update(dt * 0.28);
      return;
    }

    this.player.updateRemoteVisual(dt);
    this.ai.updateRemoteVisual(dt);

    const projAlpha = 1 - Math.exp(-26 * dt);
    for (const entry of this.remoteProjectiles.values()) {
      entry.mesh.position.lerp(entry.targetPos, projAlpha);
      entry.mesh.rotation.y = entry.facing;
    }

    this.telegraphs.update(dt);
    this.slashVfx.update(dt);
    this.npVisuals.update(dt);
    this.feedbackVfx.update(dt);
  }

  /**
   * Keeps both duelists breathing in idle stance during Title & Character Select screens.
   */
  public updateShowcase(dt: number): void {
    if (dt <= 0) return;
    this.player.updateIdleShowcase(dt);
    this.ai.updateIdleShowcase(dt);
  }

  public update(dt: number, playerInput: DuelistInputFrame): void {
    if (dt <= 0) return;
    if (this.mode === 'pvp_guest') {
      this.updateRemoteGuest(dt);
      return;
    }

    // Dramatic 0.55s Fate NP Cut-in freeze: hold duelists & telegraphs so players get full reaction time after cut-in
    if (this.npCutInFreezeRemaining > 0) {
      this.npCutInFreezeRemaining = Math.max(0, this.npCutInFreezeRemaining - dt);
      // Let Kurikara / Tsubame manifestation rise subtly during the cinematic zoom!
      this.npVisuals.update(dt * 0.28);
      return;
    }

    const fighting = this.outcome === 'FIGHTING';
    if (fighting) {
      this.stats.elapsedSec += dt;
    }

    // 1. Compute P2 input (AI in solo mode, networked remote P2 input in pvp_host mode)
    const p2Input: DuelistInputFrame =
      this.mode === 'pvp_host'
        ? this.consumeRemoteP2Input(dt)
        : this.aiBrain.computeInput(dt, this.ai, this.player, this.projectiles);

    this.player.update(dt, playerInput, fighting);
    this.ai.update(dt, p2Input, fighting);

    // If a Noble Phantasm cut-in was just triggered this frame, freeze immediately before advancing strikes
    if (this.npCutInFreezeRemaining > 0) {
      return;
    }

    // 2. Soft body-to-body separation so duelists never overlap awkwardly
    this.resolveBodySeparation();

    // 3. Tick delayed Fifth Form echoes, scheduled NP waves/cuts, active hitboxes, and Tsubame Kaze wind projectiles
    if (fighting) {
      this.updatePendingEchoes(dt);
      this.updatePendingNpStrikes(dt);
      this.updateActiveStrikes(dt);
      this.updateProjectiles(dt);
    }

    // 4. Tick VFX layers
    this.telegraphs.update(dt);
    this.slashVfx.update(dt);
    this.npVisuals.update(dt);
    this.feedbackVfx.update(dt);
  }

  private consumeRemoteP2Input(dt: number): DuelistInputFrame {
    const attackPressed = this.remoteAttackBuf > 0;
    const skillPressed = this.remoteSkillBuf > 0;
    const npPressed = this.remoteNpBuf > 0;
    const dashPressed = this.remoteDashBuf > 0;
    const parryPressed = this.remoteParryBuf > 0;

    // Clear consumed discrete triggers; otherwise decay gracefully
    this.remoteAttackBuf = attackPressed ? 0 : Math.max(0, this.remoteAttackBuf - dt);
    this.remoteSkillBuf = skillPressed ? 0 : Math.max(0, this.remoteSkillBuf - dt);
    this.remoteNpBuf = npPressed ? 0 : Math.max(0, this.remoteNpBuf - dt);
    this.remoteDashBuf = dashPressed ? 0 : Math.max(0, this.remoteDashBuf - dt);
    this.remoteParryBuf = parryPressed ? 0 : Math.max(0, this.remoteParryBuf - dt);

    return {
      moveWorldDir: this.remoteMoveDir,
      aimWorldPoint: this.remoteAimPoint,
      hasAimPoint: this.remoteHasAim,
      attackPressed,
      skillPressed,
      npPressed,
      dashPressed,
      parryPressed,
    };
  }

  private emitNetEvent(evt: NetCombatEvent): void {
    if (this.mode === 'pvp_host') {
      this.outgoingNetEvents.push(evt);
    }
  }

  private clearAllCombatState(): void {
    this.clearCombatObjects();
    this.feedbackVfx.clearAll();
    this.telegraphs.clearAll();
    this.slashVfx.clearAll();
    this.npVisuals.clearAll();
    this.npCutInFreezeRemaining = 0;
    this.outgoingNetEvents = [];
    this.remoteMoveDir.set(0, 0, 0);
    this.remoteHasAim = false;
    this.remoteAttackBuf = 0;
    this.remoteSkillBuf = 0;
    this.remoteNpBuf = 0;
    this.remoteDashBuf = 0;
    this.remoteParryBuf = 0;
    for (const entry of this.remoteProjectiles.values()) {
      this.scene.remove(entry.mesh);
      this.slashVfx.disposeGroup(entry.mesh);
    }
    this.remoteProjectiles.clear();
  }

  private handleDuelistEvent(evt: DuelistActionEvent): void {
    switch (evt.type) {
      case 'dash_start':
        this.feedbackVfx.spawnDashBurst(evt.position, evt.direction, evt.color);
        this.audio.playDash();
        this.emitNetEvent({
          kind: 'dash_start',
          role: evt.role,
          x: evt.position.x,
          z: evt.position.z,
          dx: evt.direction.x,
          dz: evt.direction.z,
          color: evt.color,
        });
        break;

      case 'attack_windup': {
        const attacker = this.getController(evt.role);
        // Diegetic combat readability: subtle metallic blade cue on enemy swings & heavy combo finishers
        if (evt.role === 'ai' || evt.comboIndex === 2) {
          this.audio.playWindupCue(attacker.duelistId, evt.comboIndex === 2);
        }
        this.emitNetEvent({
          kind: 'attack_windup',
          role: evt.role,
          duelistId: attacker.duelistId,
          isFinisher: evt.comboIndex === 2,
        });
        break;
      }

      case 'attack_execute': {
        const strikeId = this.nextStrikeId++;
        this.activeStrikes.push({
          id: strikeId,
          attackerRole: evt.role,
          origin: evt.position.clone(),
          facingAngle: evt.facingAngle,
          hitbox: evt.hit.hitbox,
          damage: evt.damage,
          postureDamage: evt.postureDamage,
          hitstopSec: evt.hit.hitstopSec,
          knockback: evt.hit.knockback,
          unblockable: false,
          remainingSec: evt.hit.activeSec,
          hasResolved: false,
          isEcho: false,
          isSkill: false,
          comboHitIndex: evt.comboIndex,
          anchoredToAttacker: true,
          slashColor: evt.hit.slashColor,
        });

        const attacker = this.getController(evt.role);
        const slashTheme: SlashVfxTheme =
          attacker.duelistId === 'kojirou'
            ? 'wind'
            : evt.hit.hand === 'right'
              ? 'fire'
              : evt.hit.hand === 'left'
                ? 'water'
                : 'dual';

        this.slashVfx.spawnSlash({
          origin: evt.position,
          facingAngle: evt.facingAngle,
          hitbox: evt.hit.hitbox,
          swingDir: evt.hit.swingDir,
          color: evt.hit.slashColor,
          coreColor: evt.hit.slashCoreColor,
          theme: slashTheme,
          isEcho: false,
        });
        this.audio.playSlash(slashTheme, evt.comboIndex === 2, false);
        this.emitNetEvent({
          kind: 'slash',
          originX: evt.position.x,
          originZ: evt.position.z,
          facing: evt.facingAngle,
          hitbox: evt.hit.hitbox,
          swingDir: evt.hit.swingDir,
          color: evt.hit.slashColor,
          coreColor: evt.hit.slashCoreColor,
          theme: slashTheme,
          isEcho: false,
          isFinisher: evt.comboIndex === 2,
        });

        // Musashi Fifth Form: every basic attack schedules a spiritual double-hit echo!
        if (evt.fifthFormActive) {
          if (attacker.duelistProfile.skill.kind === 'fifth_form') {
            const sk = attacker.duelistProfile.skill;
            this.pendingEchoes.push({
              attackerRole: evt.role,
              origin: evt.position.clone(),
              facingAngle: evt.facingAngle,
              comboHit: evt.hit,
              damage: evt.damage * sk.echoDamageRatio,
              postureDamage: evt.postureDamage * sk.echoPostureDamageRatio,
              delayRemaining: sk.echoDelaySec,
              parentStrikeId: strikeId,
            });
          }
        }
        break;
      }

      case 'skill_windup': {
        const attacker = this.getController(evt.role);
        this.audio.playWindupCue(attacker.duelistId, true);
        this.emitNetEvent({
          kind: 'skill_windup',
          duelistId: attacker.duelistId,
        });
        break;
      }

      case 'skill_fifth_form_execute': {
        const strikeId = this.nextStrikeId++;
        this.activeStrikes.push({
          id: strikeId,
          attackerRole: evt.role,
          origin: evt.position.clone(),
          facingAngle: evt.facingAngle,
          hitbox: evt.skill.hitbox,
          damage: evt.damage,
          postureDamage: evt.postureDamage,
          hitstopSec: evt.skill.hitstopSec,
          knockback: evt.skill.knockback,
          unblockable: false,
          remainingSec: 0.13,
          hasResolved: false,
          isEcho: false,
          isSkill: true,
          anchoredToAttacker: true,
          slashColor: evt.skill.slashColor,
        });

        this.slashVfx.spawnSlash({
          origin: evt.position,
          facingAngle: evt.facingAngle,
          hitbox: evt.skill.hitbox,
          swingDir: 0,
          color: evt.skill.slashColor,
          coreColor: evt.skill.slashCoreColor,
          theme: 'dual',
          isEcho: false,
        });
        this.feedbackVfx.spawnRingPulse(evt.position, 0xff5a36, 1.45, 0.28);
        this.audio.playFifthFormActivate();
        this.emitNetEvent({
          kind: 'slash',
          originX: evt.position.x,
          originZ: evt.position.z,
          facing: evt.facingAngle,
          hitbox: evt.skill.hitbox,
          swingDir: 0,
          color: evt.skill.slashColor,
          coreColor: evt.skill.slashCoreColor,
          theme: 'dual',
          isEcho: false,
          isFinisher: true,
        });
        this.emitNetEvent({
          kind: 'fifth_form_activate',
          x: evt.position.x,
          z: evt.position.z,
        });
        break;
      }

      case 'skill_tsubame_wave': {
        const dir = new THREE.Vector3(Math.sin(evt.facingAngle), 0, Math.cos(evt.facingAngle));
        const spawnPos = evt.position.clone().addScaledVector(dir, 0.75);
        spawnPos.y = 0;

        const mesh = this.slashVfx.createWindSlashMesh(
          evt.skill.waveWidth,
          evt.skill.slashColor,
          evt.skill.slashCoreColor
        );
        mesh.position.set(spawnPos.x, 1.05, spawnPos.z);
        mesh.rotation.y = evt.facingAngle;
        this.scene.add(mesh);

        this.projectiles.push({
          id: this.nextStrikeId++,
          attackerRole: evt.role,
          position: spawnPos,
          direction: dir,
          facingAngle: evt.facingAngle,
          speed: evt.skill.waveSpeed,
          traveled: 0,
          maxRange: evt.skill.waveRange,
          width: evt.skill.waveWidth,
          damage: evt.damage,
          postureDamage: evt.postureDamage,
          hitstopSec: evt.skill.hitstopSec,
          knockback: evt.skill.knockback,
          hasResolved: false,
          slashColor: evt.skill.slashColor,
          slashCoreColor: evt.skill.slashCoreColor,
          mesh,
        });

        this.audio.playTsubameKazeWave(evt.waveIndex);
        if (evt.waveIndex === 0) {
          this.feedbackVfx.spawnRingPulse(evt.position, 0x9b87f5, 1.35, 0.24);
        }
        this.emitNetEvent({
          kind: 'tsubame_wave_sfx',
          waveIndex: evt.waveIndex,
          x: evt.position.x,
          z: evt.position.z,
        });
        break;
      }

      case 'np_ready': {
        const owner = this.getController(evt.role);
        this.feedbackVfx.spawnRingPulse(owner.position, evt.np.primaryColor, 2.0, 0.36);
        this.audio.playNpReady(evt.reason === 'low_hp');
        if (evt.reason === 'low_hp') {
          this.hooks.onCameraShake(0.28, 0.24);
        }
        this.emitNetEvent({
          kind: 'np_ready',
          role: evt.role,
          x: owner.position.x,
          z: owner.position.z,
          color: evt.np.primaryColor,
          lowHp: evt.reason === 'low_hp',
        });
        break;
      }

      case 'np_activate': {
        const caster = this.getController(evt.role);
        if (evt.role === 'player') {
          this.stats.playerUsedNp = true;
        } else {
          this.stats.aiUsedNp = true;
        }

        // Cancel any prior telegraphs or echoes from caster
        this.telegraphs.cancelByOwner(evt.role);
        this.cancelEchoesForOwner(evt.role);

        // Trigger 0.55s cinematic cut-in freeze + focused camera zoom
        this.npCutInFreezeRemaining = COMBAT_CONSTANTS.np.cutInFreezeSec;
        this.audio.playNpCutIn(caster.duelistId);
        this.hooks.onNpCutIn({
          role: evt.role,
          duelistId: caster.duelistId,
          duelistName: caster.duelistProfile.displayName,
          np: evt.np,
          durationSec: COMBAT_CONSTANTS.np.cutInFreezeSec,
          ownerTag:
            this.mode === 'solo'
              ? undefined
              : evt.role === this.localRole
                ? 'NOBLE PHANTASM · VOCÊ'
                : 'NOBLE PHANTASM · RIVAL',
        });
        this.hooks.onDramaticZoom(
          COMBAT_CONSTANTS.np.cutInZoomMultiplier,
          COMBAT_CONSTANTS.np.cutInZoomHoldSec,
          evt.position
        );
        this.hooks.onCameraShake(0.24, 0.28);
        this.feedbackVfx.spawnRingPulse(evt.position, evt.np.primaryColor, 2.4, 0.4);
        this.emitNetEvent({
          kind: 'np_activate',
          role: evt.role,
          duelistId: caster.duelistId,
          x: evt.position.x,
          z: evt.position.z,
          facing: evt.facingAngle,
          windupSec: evt.windupSec,
        });

        if (evt.np.kind === 'kurikara_tensho') {
          this.npVisuals.spawnKurikaraManifest(
            evt.position,
            evt.facingAngle,
            evt.windupSec + evt.np.activeDurationSec + 0.6
          );
          this.telegraphs.spawnTelegraph({
            ownerRole: evt.role,
            origin: evt.position,
            facingAngle: evt.facingAngle,
            hitbox: {
              shape: 'rect',
              range: evt.np.laneRange,
              width: evt.np.laneWidth,
              forwardOffset: evt.np.forwardOffset,
            },
            durationSec: evt.windupSec,
            color: evt.np.primaryColor,
            unblockable: true,
            trackRatio: 0,
          });
        } else {
          // Kojirou: freeze sakura petals suspended in mid-air + muffle wind + manifest 3 crossed dimensional lanes!
          this.hooks.onFreezePetals(evt.np.petalFreezeDurationSec);
          this.audio.freezeAmbience(evt.np.petalFreezeDurationSec);
          this.npVisuals.spawnTsubameCageManifest(
            evt.position,
            evt.facingAngle,
            evt.np,
            evt.windupSec + evt.np.activeDurationSec + 0.35
          );
          const lanes = this.computeTsubameLanes(evt.position, evt.facingAngle, evt.np);
          for (const lane of lanes) {
            this.telegraphs.spawnTelegraph({
              ownerRole: evt.role,
              origin: lane.origin,
              facingAngle: lane.angle,
              hitbox: {
                shape: 'rect',
                range: evt.np.laneLength,
                width: evt.np.laneWidth,
                forwardOffset: 0,
              },
              durationSec: evt.windupSec,
              color: evt.np.primaryColor,
              unblockable: true,
              trackRatio: 0,
            });
          }
        }
        break;
      }

      case 'np_execute': {
        if (evt.np.kind === 'kurikara_tensho') {
          const np = evt.np;
          for (let i = 0; i < np.slashCount; i++) {
            const waveIdx = i;
            const isFinal = waveIdx === np.slashCount - 1;
            const originClone = evt.position.clone();
            const facing = evt.facingAngle;
            this.pendingNpStrikes.push({
              attackerRole: evt.role,
              origin: originClone,
              facingAngle: facing,
              hitbox: {
                shape: 'rect',
                range: np.laneRange,
                width: np.laneWidth,
                forwardOffset: np.forwardOffset,
              },
              damage: np.damagePerSlash * evt.damageMultiplier,
              hitstopSec: isFinal ? np.hitstopSec * 1.45 : np.hitstopSec,
              knockback: isFinal ? np.knockback * 1.35 : np.knockback * 0.55,
              delayRemaining: waveIdx * np.slashIntervalSec,
              activeDurationSec: 0.085,
              slashColor: waveIdx === 1 ? np.secondaryColor : np.primaryColor,
              targetRadiusOverride: COMBAT_CONSTANTS.np.precisionLaneHurtboxRadius + 0.08,
              onSpawnVfx: () => {
                this.npVisuals.spawnKurikaraWave(originClone, facing, np, waveIdx);
                this.audio.playKurikaraWave(waveIdx, isFinal);
                this.hooks.onCameraShake(isFinal ? 0.52 : 0.28, 0.22);
                this.emitNetEvent({
                  kind: 'np_kurikara_wave',
                  x: originClone.x,
                  z: originClone.z,
                  facing,
                  waveIdx,
                  isFinal,
                });
              },
            });
          }
        } else {
          const np = evt.np;
          const lanes = this.computeTsubameLanes(evt.position, evt.facingAngle, np);
          for (let i = 0; i < lanes.length; i++) {
            const lane = lanes[i];
            const cutIdx = i;
            this.pendingNpStrikes.push({
              attackerRole: evt.role,
              origin: lane.origin.clone(),
              facingAngle: lane.angle,
              hitbox: {
                shape: 'rect',
                range: np.laneLength,
                width: np.laneWidth,
                forwardOffset: 0,
              },
              damage: np.damagePerCut * evt.damageMultiplier,
              hitstopSec: np.hitstopSec,
              knockback: cutIdx === lanes.length - 1 ? np.knockback : np.knockback * 0.35,
              delayRemaining: cutIdx * np.cutMicroIntervalSec,
              activeDurationSec: 0.08,
              slashColor: np.primaryColor,
              targetRadiusOverride: COMBAT_CONSTANTS.np.precisionLaneHurtboxRadius,
              onSpawnVfx: () => {
                this.npVisuals.spawnTsubameDimensionalSlash(
                  lane.origin,
                  lane.angle,
                  np.laneLength,
                  np.laneWidth,
                  np.primaryColor,
                  np.coreColor,
                  cutIdx
                );
                this.audio.playTsubameGaeshiCut(cutIdx);
                this.hooks.onCameraShake(0.42, 0.24);
                this.emitNetEvent({
                  kind: 'np_tsubame_cut',
                  x: lane.origin.x,
                  z: lane.origin.z,
                  angle: lane.angle,
                  cutIdx,
                });
              },
            });
          }
        }
        break;
      }

      case 'np_unavailable': {
        if (evt.role === 'player') {
          this.audio.playPostureInsufficient();
          this.hooks.onNpUnavailable?.();
        } else {
          this.emitNetEvent({ kind: 'np_unavailable', role: evt.role });
        }
        break;
      }

      case 'parry_start':
        if (evt.role === 'player') {
          this.audio.playParryStart();
        } else {
          this.emitNetEvent({ kind: 'parry_start', role: evt.role });
        }
        break;

      case 'parry_success': {
        const defender = this.getController(evt.role);
        defender.addNpCharge(COMBAT_CONSTANTS.np.gainParrySuccess);

        this.feedbackVfx.spawnParrySuccessBurst(evt.position, evt.color);
        this.audio.playParrySuccess(defender.duelistId);
        this.hooks.onHitstop(COMBAT_CONSTANTS.parry.successHitstopSec);
        this.hooks.onCameraShake(0.36, 0.24);
        this.emitNetEvent({
          kind: 'parry_success',
          role: evt.role,
          duelistId: defender.duelistId,
          x: evt.position.x,
          z: evt.position.z,
          color: evt.color,
        });

        if (evt.role === 'player') {
          this.stats.playerParries++;
        } else {
          this.stats.aiParries++;
        }
        break;
      }

      case 'parry_whiff':
        this.feedbackVfx.spawnRingPulse(evt.position, 0xc92a3e, 1.9, 0.26);
        this.audio.playParryWhiff();
        this.emitNetEvent({ kind: 'parry_whiff', x: evt.position.x, z: evt.position.z });
        break;

      case 'stagger_break':
        this.telegraphs.cancelByOwner(evt.role);
        this.cancelStrikesByOwner(evt.role);
        this.feedbackVfx.spawnStaggerBreakBurst(evt.position);
        this.audio.playStaggerBreak();
        this.hooks.onHitstop(0.11);
        this.hooks.onCameraShake(0.45, 0.3);
        this.emitNetEvent({
          kind: 'stagger_break',
          role: evt.role,
          x: evt.position.x,
          z: evt.position.z,
        });
        if (evt.role === 'ai') {
          this.stats.playerPostureBreaks++;
        } else {
          this.stats.aiPostureBreaks++;
        }
        break;

      case 'stagger_recover':
        this.feedbackVfx.spawnRingPulse(evt.position, 0x59d5ff, 2.2, 0.3);
        this.audio.playStaggerRecover();
        this.emitNetEvent({ kind: 'stagger_recover', x: evt.position.x, z: evt.position.z });
        break;

      case 'iframe_dodge':
        this.feedbackVfx.spawnRingPulse(evt.position, 0x7dd3fc, 2.4, 0.3);
        this.audio.playPerfectDodge();
        this.emitNetEvent({ kind: 'iframe_dodge', x: evt.position.x, z: evt.position.z });
        break;

      case 'posture_insufficient':
        if (evt.role === 'player') {
          this.audio.playPostureInsufficient();
          this.hooks.onPostureInsufficient?.(evt.actionName, evt.required);
        } else {
          this.emitNetEvent({
            kind: 'posture_insufficient',
            role: evt.role,
            actionName: evt.actionName,
            required: evt.required,
          });
        }
        break;

      case 'defeated':
        this.telegraphs.clearAll();
        this.clearCombatObjects();
        this.npCutInFreezeRemaining = 0;
        this.audio.playDefeatFinisher();
        this.hooks.onHitstop(0.18);
        this.hooks.onCameraShake(0.55, 0.42);
        this.hooks.onDramaticZoom(0.76, 0.9, evt.position);
        this.outcome = evt.role === 'ai' ? 'VICTORY' : 'DEFEAT';
        this.emitNetEvent({
          kind: 'defeated',
          role: evt.role,
          x: evt.position.x,
          z: evt.position.z,
        });
        break;

      case 'hit_taken':
      case 'parry_recoil':
        break;
    }
  }

  private updatePendingEchoes(dt: number): void {
    for (let i = this.pendingEchoes.length - 1; i >= 0; i--) {
      const echo = this.pendingEchoes[i];
      echo.delayRemaining -= dt;
      if (echo.delayRemaining <= 0) {
        this.pendingEchoes.splice(i, 1);
        const attacker = this.getController(echo.attackerRole);
        if (attacker.isDefeated || attacker.posture.isStaggered) continue;

        this.activeStrikes.push({
          id: this.nextStrikeId++,
          attackerRole: echo.attackerRole,
          origin: echo.origin.clone(),
          facingAngle: echo.facingAngle,
          hitbox: echo.comboHit.hitbox,
          damage: echo.damage,
          postureDamage: echo.postureDamage,
          hitstopSec: 0.028,
          knockback: echo.comboHit.knockback * 0.45,
          unblockable: false,
          remainingSec: 0.08,
          hasResolved: false,
          isEcho: true,
          isSkill: false,
          anchoredToAttacker: true,
          slashColor: 0x38bdf8,
        });

        const echoTheme: SlashVfxTheme =
          echo.comboHit.hand === 'right'
            ? 'water'
            : echo.comboHit.hand === 'left'
              ? 'fire'
              : 'dual';
        const echoColor = echoTheme === 'fire' ? 0xff5a36 : 0x38bdf8;
        const echoCore = echoTheme === 'fire' ? 0xffe48f : 0xe8fbff;

        this.slashVfx.spawnSlash({
          origin: echo.origin,
          facingAngle: echo.facingAngle,
          hitbox: echo.comboHit.hitbox,
          swingDir: echo.comboHit.swingDir,
          color: echoColor,
          coreColor: echoCore,
          theme: echoTheme,
          isEcho: true,
          height: 1.15,
        });
        this.audio.playSlash(echoTheme, false, true);
        this.emitNetEvent({
          kind: 'slash',
          originX: echo.origin.x,
          originZ: echo.origin.z,
          facing: echo.facingAngle,
          hitbox: echo.comboHit.hitbox,
          swingDir: echo.comboHit.swingDir,
          color: echoColor,
          coreColor: echoCore,
          theme: echoTheme,
          isEcho: true,
          isFinisher: false,
          height: 1.15,
        });
      }
    }
  }

  private updatePendingNpStrikes(dt: number): void {
    for (let i = this.pendingNpStrikes.length - 1; i >= 0; i--) {
      const pending = this.pendingNpStrikes[i];
      pending.delayRemaining -= dt;
      if (pending.delayRemaining <= 0) {
        this.pendingNpStrikes.splice(i, 1);
        const attacker = this.getController(pending.attackerRole);
        if (attacker.isDefeated) continue;

        pending.onSpawnVfx();

        this.activeStrikes.push({
          id: this.nextStrikeId++,
          attackerRole: pending.attackerRole,
          origin: pending.origin.clone(),
          facingAngle: pending.facingAngle,
          hitbox: pending.hitbox,
          damage: pending.damage,
          postureDamage: COMBAT_CONSTANTS.posture.max,
          hitstopSec: pending.hitstopSec,
          knockback: pending.knockback,
          unblockable: true,
          guaranteedStagger: true,
          remainingSec: pending.activeDurationSec,
          hasResolved: false,
          isEcho: false,
          isSkill: false,
          isNp: true,
          anchoredToAttacker: false,
          targetRadiusOverride: pending.targetRadiusOverride,
          slashColor: pending.slashColor,
        });
      }
    }
  }

  private updateActiveStrikes(dt: number): void {
    for (let i = this.activeStrikes.length - 1; i >= 0; i--) {
      const strike = this.activeStrikes[i];
      strike.remainingSec -= dt;

      if (!strike.hasResolved) {
        const attacker = this.getController(strike.attackerRole);
        const defender = this.getOpponent(strike.attackerRole);

        // Keep melee strikes anchored near moving attacker during lunge; NP lanes stay fixed where telegraphed!
        if (strike.anchoredToAttacker !== false) {
          strike.origin.copy(attacker.position);
        }

        const hit = testHitbox(
          strike.origin,
          strike.facingAngle,
          strike.hitbox,
          defender.position,
          strike.targetRadiusOverride ?? COMBAT_CONSTANTS.duelist.collisionRadius
        );

        if (hit) {
          strike.hasResolved = true;
          this.resolveStrikeImpact(attacker, defender, strike);
        }
      }

      if (strike.remainingSec <= 0 || strike.hasResolved) {
        this.activeStrikes.splice(i, 1);
      }
    }
  }

  private updateProjectiles(dt: number): void {
    const maxArenaR = ARENA_CONFIG.radius + 1.2;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      const step = proj.speed * dt;
      proj.position.addScaledVector(proj.direction, step);
      proj.traveled += step;
      proj.mesh.position.set(proj.position.x, 1.05, proj.position.z);

      if (!proj.hasResolved) {
        const attacker = this.getController(proj.attackerRole);
        const defender = this.getOpponent(proj.attackerRole);

        const hit = testProjectileHit(
          proj.position,
          proj.facingAngle,
          proj.width,
          0.75,
          defender.position,
          COMBAT_CONSTANTS.duelist.collisionRadius
        );

        if (hit) {
          proj.hasResolved = true;
          const res = defender.receiveStrike({
            damage: proj.damage,
            postureDamage: proj.postureDamage,
            knockback: proj.knockback,
            unblockable: false,
            sourcePos: proj.position,
            isProjectile: true,
          });

          if (res.outcome === 'parried') {
            attacker.onAttackParried(defender.position, 0, true);
          } else if (res.outcome === 'hit') {
            attacker.addNpCharge(COMBAT_CONSTANTS.np.gainTsubameWaveHit);
            this.checkAiLowHpNpUnlock(defender);
            this.onDamageLanded(attacker.role, defender.position, proj.damage, proj.slashColor, proj.hitstopSec, false);
          }
        }
      }

      const outOfArena =
        proj.position.x * proj.position.x + proj.position.z * proj.position.z > maxArenaR * maxArenaR;
      if (proj.hasResolved || proj.traveled >= proj.maxRange || outOfArena) {
        this.scene.remove(proj.mesh);
        this.slashVfx.disposeGroup(proj.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private resolveStrikeImpact(
    attacker: DuelistController,
    defender: DuelistController,
    strike: ActiveStrike
  ): void {
    const res = defender.receiveStrike({
      damage: strike.damage,
      postureDamage: strike.postureDamage,
      knockback: strike.knockback,
      unblockable: strike.unblockable,
      guaranteedStagger: strike.guaranteedStagger,
      sourcePos: attacker.position,
      isProjectile: false,
    });

    if (res.outcome === 'parried') {
      // Cancel any queued Fifth Form echo linked to this parried swing
      this.cancelEchoesByParentStrike(strike.id);
      this.telegraphs.cancelByOwner(attacker.role);
      this.emitNetEvent({ kind: 'cancel_telegraphs', role: attacker.role });
      attacker.onAttackParried(defender.position, res.parryPushback, false);
    } else if (res.outcome === 'hit') {
      // Award NP gauge charge per GDD 4.1.D (attacks +4%..+8%, skill +10%; NP itself grants 0)
      if (!strike.isNp) {
        if (strike.isSkill) {
          attacker.addNpCharge(COMBAT_CONSTANTS.np.gainFifthFormHit);
        } else if (strike.isEcho) {
          attacker.addNpCharge(COMBAT_CONSTANTS.np.gainEchoHit);
        } else if (strike.comboHitIndex !== undefined) {
          const idx = Math.max(0, Math.min(2, strike.comboHitIndex));
          attacker.addNpCharge(COMBAT_CONSTANTS.np.gainComboHits[idx]);
        }
      }

      this.checkAiLowHpNpUnlock(defender);

      const heavy = strike.isNp || strike.damage >= 30 || strike.isSkill;
      this.onDamageLanded(
        attacker.role,
        defender.position,
        strike.damage,
        strike.slashColor,
        strike.hitstopSec,
        heavy,
        Boolean(strike.isNp)
      );
    }
  }

  /**
   * Guaranteed Climax rule:
   * - Solo: AI unlocks NP at <= 15% HP
   * - PvP: BOTH players unlock NP at <= 20% HP symmetrically
   */
  private checkAiLowHpNpUnlock(defender: DuelistController): void {
    const eligibleRole = this.mode === 'pvp_host' || defender.role === 'ai';
    const threshold =
      this.mode === 'pvp_host'
        ? COMBAT_CONSTANTS.pvp.lowHpNpUnlockRatio
        : COMBAT_CONSTANTS.np.aiAutoUnlockHpRatio;

    if (
      eligibleRole &&
      !defender.isDefeated &&
      defender.currentNpStatus === 'CHARGING' &&
      defender.hp / Math.max(1, defender.maxHp) <= threshold
    ) {
      defender.triggerLowHpNpUnlock();
    }
  }

  /**
   * Computes Kojirou's 3 simultaneous crossed dimensional slash lanes converging at 3.85m ahead.
   */
  private computeTsubameLanes(
    origin: THREE.Vector3,
    facingAngle: number,
    np: TsubameGaeshiNpData
  ): Array<{ origin: THREE.Vector3; angle: number }> {
    const fwdX = Math.sin(facingAngle);
    const fwdZ = Math.cos(facingAngle);
    const centerX = origin.x + fwdX * np.convergenceDistance;
    const centerZ = origin.z + fwdZ * np.convergenceDistance;
    const halfLen = np.laneLength * 0.5;

    return np.laneAnglesDeg.map((deg) => {
      const angle = facingAngle + THREE.MathUtils.degToRad(deg);
      const lx = Math.sin(angle);
      const lz = Math.cos(angle);
      return {
        origin: new THREE.Vector3(centerX - lx * halfLen, 0, centerZ - lz * halfLen),
        angle,
      };
    });
  }

  private onDamageLanded(
    attackerRole: DuelistRole,
    impactPos: THREE.Vector3,
    damage: number,
    color: number,
    hitstopSec: number,
    heavy: boolean,
    isNp = false
  ): void {
    if (attackerRole === 'player') {
      this.stats.playerHitsLanded++;
      this.stats.damageDealt += damage;
    } else {
      this.stats.aiHitsLanded++;
      this.stats.aiDamageDealt += damage;
    }

    this.feedbackVfx.spawnHitImpact(impactPos, color, heavy);
    this.audio.playHit(heavy, isNp);
    this.hooks.onHitstop(hitstopSec);
    this.hooks.onCameraShake(heavy ? 0.32 : 0.16, heavy ? 0.2 : 0.12);
    this.emitNetEvent({
      kind: 'hit_impact',
      x: impactPos.x,
      z: impactPos.z,
      color,
      heavy,
      isNp,
      hitstopSec,
    });
  }

  private resolveBodySeparation(): void {
    // Allow smooth pass-through during active Dash i-frames
    if (this.player.isInvulnerable || this.ai.isInvulnerable) return;

    const dx = this.ai.position.x - this.player.position.x;
    const dz = this.ai.position.z - this.player.position.z;
    const distSq = dx * dx + dz * dz;
    const minSep = COMBAT_CONSTANTS.duelist.minSeparation;

    if (distSq < minSep * minSep) {
      const dist = Math.sqrt(Math.max(distSq, 1e-6));
      const nx = dist > 1e-4 ? dx / dist : 0;
      const nz = dist > 1e-4 ? dz / dist : -1;
      const overlap = (minSep - dist) * 0.5;

      this.player.applyDisplacement(-nx * overlap, -nz * overlap);
      this.ai.applyDisplacement(nx * overlap, nz * overlap);
    }
  }

  private cancelStrikesByOwner(role: DuelistRole): void {
    for (let i = this.activeStrikes.length - 1; i >= 0; i--) {
      if (this.activeStrikes[i].attackerRole === role) {
        this.activeStrikes.splice(i, 1);
      }
    }
    this.cancelEchoesForOwner(role);
    for (let i = this.pendingNpStrikes.length - 1; i >= 0; i--) {
      if (this.pendingNpStrikes[i].attackerRole === role) {
        this.pendingNpStrikes.splice(i, 1);
      }
    }
  }

  private cancelEchoesForOwner(role: DuelistRole): void {
    for (let i = this.pendingEchoes.length - 1; i >= 0; i--) {
      if (this.pendingEchoes[i].attackerRole === role) {
        this.pendingEchoes.splice(i, 1);
      }
    }
  }

  private cancelEchoesByParentStrike(parentStrikeId: number): void {
    for (let i = this.pendingEchoes.length - 1; i >= 0; i--) {
      if (this.pendingEchoes[i].parentStrikeId === parentStrikeId) {
        this.pendingEchoes.splice(i, 1);
      }
    }
  }

  private clearCombatObjects(): void {
    this.activeStrikes.length = 0;
    this.pendingEchoes.length = 0;
    this.pendingNpStrikes.length = 0;
    for (const proj of this.projectiles) {
      this.scene.remove(proj.mesh);
      this.slashVfx.disposeGroup(proj.mesh);
    }
    this.projectiles.length = 0;
  }

  private getController(role: DuelistRole): DuelistController {
    return role === 'player' ? this.player : this.ai;
  }

  private getOpponent(role: DuelistRole): DuelistController {
    return role === 'player' ? this.ai : this.player;
  }

  private createFreshStats(): DuelStats {
    return {
      elapsedSec: 0,
      playerParries: 0,
      aiParries: 0,
      playerPostureBreaks: 0,
      aiPostureBreaks: 0,
      playerHitsLanded: 0,
      aiHitsLanded: 0,
      damageDealt: 0,
      aiDamageDealt: 0,
      playerUsedNp: false,
      aiUsedNp: false,
    };
  }
}
