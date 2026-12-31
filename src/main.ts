import './style.css';
import * as THREE from 'three';
import { Engine } from './core/Engine';
import { InputManager } from './core/InputManager';
import { CameraController } from './core/CameraController';
import { AudioManager } from './core/AudioManager';
import { LightingRig } from './world/LightingRig';
import { ArenaBuilder } from './world/ArenaBuilder';
import { ArenaProps } from './world/ArenaProps';
import { SakuraPetals } from './world/SakuraPetals';
import { CombatManager } from './entities/CombatManager';
import { ActionFeedbackVfx } from './vfx/ActionFeedbackVfx';
import { GroundTelegraphManager } from './vfx/GroundTelegraph';
import { SwordSlashVfx } from './vfx/SwordSlashVfx';
import { NPVisuals } from './vfx/NPVisuals';
import { DuelHud } from './ui/DuelHud';
import { NPCutInOverlay } from './ui/NPCutInOverlay';
import { TitleScreen } from './ui/TitleScreen';
import { CharacterSelectScreen, PvpSelectState } from './ui/CharacterSelectScreen';
import { MultiplayerLobbyScreen } from './ui/MultiplayerLobbyScreen';
import { PauseOverlay } from './ui/PauseOverlay';
import { EndScreen } from './ui/EndScreen';
import { preloadAllUiAssets } from './ui/uiAssets';
import { preloadDuelistModels } from './entities/ModelLoader';
import { DuelistId } from './data/duelistProfiles';
import { MultiplayerClient } from './net/MultiplayerClient';
import { DuelStartPayload, RematchVote, RoomSeat, RoomStatePayload } from './net/protocol';

type AppScreen = 'TITLE' | 'LOBBY' | 'SELECT' | 'DUEL' | 'PAUSED' | 'RESULT';

const RESULT_REVEAL_DELAY_SEC = 0.85;
const HOST_STATE_SEND_INTERVAL_SEC = 1 / 30;
const GUEST_INPUT_SEND_INTERVAL_SEC = 1 / 30;

function bootstrap(): void {
  const appEl = document.getElementById('app');
  const viewport = document.getElementById('viewport');
  const hudRoot = document.getElementById('hud-root');
  const screenRoot = document.getElementById('screen-root');
  if (!appEl || !viewport || !hudRoot || !screenRoot) {
    throw new Error('Missing #app, #viewport, #hud-root, or #screen-root mount elements.');
  }

  preloadAllUiAssets();
  preloadDuelistModels();

  // 1. Core Engine, Camera, Audio, and Input + Ground Raycast
  const engine = new Engine(viewport);
  const cameraController = new CameraController(engine.width / engine.height);
  engine.onResize((w, h) => cameraController.resize(w, h));

  const audio = new AudioManager();
  audio.preloadAssets();
  const unlockAudioOnce = (): void => {
    audio.unlock();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true });

  const input = new InputManager(engine.domElement);
  input.setCombatEnabled(false);

  // 2. Stylized Bold Graphic Nocturnal Arena (Blender arena.glb + dynamic lights + petals)
  new LightingRig(engine.scene);
  const arenaProps = new ArenaProps(engine.scene);
  const arenaBuilder = new ArenaBuilder(engine.scene, {
    onArenaModelLoaded: () => arenaProps.setGreyboxVisualsVisible(false),
  });
  const sakuraPetals = new SakuraPetals(engine.scene, 88);

  // 3. VFX Layers
  const feedbackVfx = new ActionFeedbackVfx(engine.scene);
  const telegraphs = new GroundTelegraphManager(engine.scene);
  const slashVfx = new SwordSlashVfx(engine.scene);
  const npVisuals = new NPVisuals(engine.scene);

  // 4. Screen State, PvP Session State & UI Layer Orchestration
  let currentScreen: AppScreen = 'TITLE';
  let sessionMode: 'solo' | 'pvp' = 'solo';
  let selectedDuelist: DuelistId = 'musashi';
  let resultRevealTimer = 0;

  let pvpRoom: RoomStatePayload | null = null;
  let pvpSeat: RoomSeat | null = null;
  let pvpLocalName = 'Espadachim';
  let pvpRivalName = 'Desafiante';
  let pvpDuelOverSent = false;
  let hostStateSendAccum = 0;
  let guestInputSendAccum = 0;
  let guestInputSeq = 0;

  let hud!: DuelHud;
  let npCutIn!: NPCutInOverlay;
  let titleScreen!: TitleScreen;
  let lobbyScreen!: MultiplayerLobbyScreen;
  let selectScreen!: CharacterSelectScreen;
  let pauseOverlay!: PauseOverlay;
  let endScreen!: EndScreen;
  let mp!: MultiplayerClient;

  const combat = new CombatManager(
    engine.scene,
    selectedDuelist,
    feedbackVfx,
    telegraphs,
    slashVfx,
    npVisuals,
    audio,
    {
      onHitstop: (durationSec) => engine.triggerHitstop(durationSec),
      onCameraShake: (intensity, durationSec) => cameraController.addShake(intensity, durationSec),
      onDramaticZoom: (zoomMultiplier, durationSec, focusWorldPoint) =>
        cameraController.triggerDramaticZoom(zoomMultiplier, durationSec, focusWorldPoint),
      onNpCutIn: (evt) => npCutIn.trigger(evt),
      onFreezePetals: (durationSec) => sakuraPetals.freezeFor(durationSec),
      onPostureInsufficient: (actionName) => {
        if (currentScreen === 'DUEL') {
          hud.pulsePostureWarning(actionName);
        }
      },
      onNpUnavailable: () => {
        if (currentScreen === 'DUEL') {
          hud.pulseNpUnavailable();
        }
      },
    }
  );

  const syncCursorMode = (): void => {
    appEl.classList.toggle('in-duel', currentScreen === 'DUEL');
  };

  const buildPvpSelectState = (room: RoomStatePayload): PvpSelectState | null => {
    if (!room.p1 || !room.p2 || !pvpSeat) return null;
    const localSeat = pvpSeat === 'p1' ? room.p1 : room.p2;
    const rivalSeat = pvpSeat === 'p1' ? room.p2 : room.p1;
    pvpLocalName = localSeat.name;
    pvpRivalName = rivalSeat.name;
    return {
      roomName: room.name,
      localName: localSeat.name,
      rivalName: rivalSeat.name,
      localDuelistId: localSeat.duelistId,
      rivalDuelistId: rivalSeat.duelistId,
      localReady: localSeat.ready,
      rivalReady: rivalSeat.ready,
    };
  };

  const openTitleScreen = (silent = false): void => {
    if (!silent) audio.playUiBack();
    if (mp.currentRoomId) {
      mp.leaveRoom();
    }
    mp.disconnect();

    sessionMode = 'solo';
    pvpRoom = null;
    pvpSeat = null;
    currentScreen = 'TITLE';
    resultRevealTimer = 0;
    audio.setPaused(false);
    audio.stopBattleBgm(0.45);
    audio.stopNpAudio(0.15);
    input.setCombatEnabled(false);
    input.resetAll();
    npCutIn.clear();
    sakuraPetals.resetFreeze();
    hud.clearPvpMeta();
    combat.resetDuel(selectedDuelist);

    hud.setVisible(false);
    lobbyScreen.hide();
    selectScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();
    titleScreen.show();
    syncCursorMode();
  };

  const openMultiplayerLobby = (notice?: string, tone: 'info' | 'error' = 'info'): void => {
    audio.playUiConfirm();
    sessionMode = 'pvp';
    pvpRoom = null;
    pvpSeat = null;
    currentScreen = 'LOBBY';
    resultRevealTimer = 0;
    audio.setPaused(false);
    audio.stopBattleBgm(0.45);
    audio.stopNpAudio(0.15);
    input.setCombatEnabled(false);
    input.resetAll();
    npCutIn.clear();
    sakuraPetals.resetFreeze();
    hud.clearPvpMeta();
    combat.resetDuel(selectedDuelist);

    hud.setVisible(false);
    titleScreen.hide();
    selectScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();
    lobbyScreen.show();
    if (notice) {
      lobbyScreen.showNotice(notice, tone);
    } else {
      lobbyScreen.clearNotice();
    }
    syncCursorMode();

    mp.connect();
    if (mp.getStatus() === 'connected') {
      mp.requestRoomList();
    }
  };

  const leavePvpRoomToLobby = (notice?: string, tone: 'info' | 'error' = 'info'): void => {
    if (mp.currentRoomId) {
      mp.leaveRoom();
    }
    openMultiplayerLobby(notice, tone);
  };

  const openCharacterSelect = (initialId: DuelistId = selectedDuelist): void => {
    audio.playUiConfirm();
    sessionMode = 'solo';
    selectedDuelist = initialId;
    currentScreen = 'SELECT';
    resultRevealTimer = 0;
    audio.setPaused(false);
    audio.stopBattleBgm(0.45);
    audio.stopNpAudio(0.15);
    input.setCombatEnabled(false);
    input.resetAll();
    npCutIn.clear();
    sakuraPetals.resetFreeze();
    hud.clearPvpMeta();
    combat.resetDuel(selectedDuelist);

    hud.setVisible(false);
    titleScreen.hide();
    lobbyScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();
    selectScreen.show(selectedDuelist);
    syncCursorMode();
  };

  const openPvpCharacterSelect = (room: RoomStatePayload): void => {
    const state = buildPvpSelectState(room);
    if (!state) return;

    sessionMode = 'pvp';
    currentScreen = 'SELECT';
    resultRevealTimer = 0;
    audio.setPaused(false);
    audio.stopBattleBgm(0.45);
    audio.stopNpAudio(0.15);
    input.setCombatEnabled(false);
    input.resetAll();
    npCutIn.clear();
    sakuraPetals.resetFreeze();
    hud.clearPvpMeta();

    combat.setShowcaseDuelists(room.p1!.duelistId, room.p2!.duelistId);

    hud.setVisible(false);
    titleScreen.hide();
    lobbyScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();
    selectScreen.showPvp(state);
    syncCursorMode();
  };

  const startSoloDuelAs = (id: DuelistId): void => {
    audio.unlock();
    audio.playUiConfirm();
    sessionMode = 'solo';
    selectedDuelist = id;
    currentScreen = 'DUEL';
    resultRevealTimer = 0;
    audio.setPaused(false);
    audio.stopNpAudio(0.08);
    audio.startBattleBgm(true);

    titleScreen.hide();
    lobbyScreen.hide();
    selectScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();

    npCutIn.clear();
    sakuraPetals.resetFreeze();
    input.resetAll();
    input.setCombatEnabled(true);

    combat.resetDuel(id);
    const snaps = combat.getLocalAndRivalSnapshots();
    hud.clearPvpMeta();
    hud.resetForDuel(snaps.local.maxHp, snaps.rival.maxHp);
    hud.setVisible(true);
    hud.update(0, snaps.local, snaps.rival);

    cameraController.snapTo(combat.localController.position, combat.rivalController.position);
    syncCursorMode();
  };

  const startPvpDuel = (payload: DuelStartPayload): void => {
    if (!pvpSeat) return;
    audio.unlock();
    audio.playUiConfirm();

    sessionMode = 'pvp';
    currentScreen = 'DUEL';
    resultRevealTimer = 0;
    pvpDuelOverSent = false;
    hostStateSendAccum = 0;
    guestInputSendAccum = 0;
    audio.setPaused(false);
    audio.stopNpAudio(0.08);
    audio.startBattleBgm(true);

    pvpLocalName = pvpSeat === 'p1' ? payload.p1Name : payload.p2Name;
    pvpRivalName = pvpSeat === 'p1' ? payload.p2Name : payload.p1Name;

    titleScreen.hide();
    lobbyScreen.hide();
    selectScreen.hide();
    pauseOverlay.hide();
    endScreen.hide();

    npCutIn.clear();
    sakuraPetals.resetFreeze();
    input.resetAll();
    input.setCombatEnabled(true);

    const mode = pvpSeat === 'p1' ? 'pvp_host' : 'pvp_guest';
    combat.resetPvpDuel(mode, payload.p1Duelist, payload.p2Duelist);

    const snaps = combat.getLocalAndRivalSnapshots();
    hud.resetForDuel(snaps.local.maxHp, snaps.rival.maxHp);
    hud.setPvpMeta(pvpLocalName, pvpRivalName, mp.rttMs);
    hud.setVisible(true);
    hud.update(0, snaps.local, snaps.rival);

    cameraController.snapTo(combat.localController.position, combat.rivalController.position);
    syncCursorMode();

    if (mode === 'pvp_host') {
      mp.sendHostState(combat.exportHostStatePacket());
    }
  };

  const pauseDuel = (): void => {
    if (currentScreen !== 'DUEL' || combat.duelOutcome !== 'FIGHTING') return;
    audio.playUiClick();
    if (sessionMode === 'solo') {
      audio.setPaused(true);
    }
    currentScreen = 'PAUSED';
    input.setCombatEnabled(false);
    input.resetAll();
    if (sessionMode === 'pvp') {
      pauseOverlay.showPvp(
        combat.localController.duelistId,
        combat.rivalController.duelistId,
        pvpLocalName,
        pvpRivalName
      );
    } else {
      pauseOverlay.show(combat.playerDuelistId);
    }
    syncCursorMode();
  };

  const resumeDuel = (): void => {
    if (currentScreen !== 'PAUSED') return;
    audio.playUiClick();
    audio.setPaused(false);
    pauseOverlay.hide();
    currentScreen = 'DUEL';
    input.resetAll();
    input.setCombatEnabled(true);
    syncCursorMode();
  };

  const votePvpRematch = (mode: Exclude<RematchVote, null>): void => {
    if (!pvpRoom || !pvpSeat || currentScreen !== 'RESULT') return;
    audio.playUiConfirm();
    const mySeat = pvpSeat === 'p1' ? pvpRoom.p1 : pvpRoom.p2;
    const nextVote: RematchVote = mySeat?.rematchVote === mode ? null : mode;
    mp.sendRematchVote(nextVote);
  };

  // Mount Multiplayer WebSocket Client
  mp = new MultiplayerClient({
    onStatusChange: (status) => {
      lobbyScreen.setConnectionStatus(status);
      if (status === 'disconnected' && sessionMode === 'pvp' && currentScreen !== 'LOBBY' && currentScreen !== 'TITLE') {
        openMultiplayerLobby('Conexão perdida com o servidor. Tentando reconectar...', 'error');
      }
    },
    onPingChange: (rttMs) => {
      lobbyScreen.setPing(rttMs);
      hud.setPing(rttMs);
    },
    onRoomList: (rooms) => {
      lobbyScreen.setRooms(rooms);
    },
    onRoomJoined: (_roomId, seat) => {
      pvpSeat = seat;
    },
    onRoomState: (room) => {
      pvpRoom = room;
      if (room.phase === 'WAITING') {
        if (currentScreen === 'LOBBY') {
          lobbyScreen.setWaitingRoom(room);
        }
        return;
      }

      if (room.phase === 'SELECT' && room.p1 && room.p2) {
        const selectState = buildPvpSelectState(room);
        if (!selectState) return;
        if (currentScreen !== 'SELECT') {
          audio.playUiConfirm();
          openPvpCharacterSelect(room);
        } else {
          selectScreen.updatePvpState(selectState);
          combat.setShowcaseDuelists(room.p1.duelistId, room.p2.duelistId);
        }
        return;
      }

      if (room.phase === 'RESULT' && room.p1 && room.p2 && pvpSeat && currentScreen === 'RESULT') {
        const localSeat = pvpSeat === 'p1' ? room.p1 : room.p2;
        const rivalSeat = pvpSeat === 'p1' ? room.p2 : room.p1;
        endScreen.updatePvpRematch(localSeat.rematchVote, rivalSeat.rematchVote, rivalSeat.name);
      }
    },
    onRoomClosed: (reason, leaverName) => {
      const who = leaverName ? leaverName : 'Seu oponente';
      const msg =
        reason === 'opponent_disconnected'
          ? `${who} desconectou da sala.`
          : `${who} saiu da sala.`;
      audio.playUiBack();
      openMultiplayerLobby(msg, 'info');
    },
    onDuelStart: (payload) => {
      startPvpDuel(payload);
    },
    onDuelOver: () => {
      // Final outcome/snapshots already arrive via authoritative net_state + defeated event
    },
    onP2Input: (packet) => {
      if (combat.combatMode === 'pvp_host') {
        combat.setRemoteP2Input(packet);
      }
    },
    onHostState: (packet) => {
      if (combat.combatMode === 'pvp_guest') {
        combat.applyHostState(packet);
      }
    },
    onHostEvents: (events) => {
      if (combat.combatMode === 'pvp_guest') {
        combat.applyHostEvents(events);
      }
    },
    onError: (message) => {
      if (currentScreen === 'LOBBY') {
        lobbyScreen.showNotice(message, 'error');
      }
    },
  });

  // Mount Clean HUD & NP Cut-in Overlay
  hud = new DuelHud(hudRoot);
  npCutIn = new NPCutInOverlay(hudRoot);

  // Mount Screen Flows
  titleScreen = new TitleScreen(screenRoot, {
    onStartSelect: () => openCharacterSelect(selectedDuelist),
    onOpenMultiplayer: () => openMultiplayerLobby(),
  });

  lobbyScreen = new MultiplayerLobbyScreen(screenRoot, {
    onBackToTitle: () => openTitleScreen(false),
    onCreateRoom: (roomName, playerName) => {
      audio.playUiConfirm();
      pvpLocalName = playerName;
      mp.createRoom(roomName, playerName);
    },
    onJoinRoom: (roomId, playerName) => {
      audio.playUiConfirm();
      pvpLocalName = playerName;
      mp.joinRoom(roomId, playerName);
    },
    onCancelWaitingRoom: () => {
      audio.playUiBack();
      mp.leaveRoom();
      lobbyScreen.setWaitingRoom(null);
    },
    onRefreshRooms: () => {
      audio.playUiClick();
      mp.requestRoomList();
    },
    onReconnect: () => {
      audio.playUiClick();
      mp.connect();
    },
  });

  selectScreen = new CharacterSelectScreen(screenRoot, {
    onPreviewChange: (id) => {
      audio.playUiSelect();
      selectedDuelist = id;
      if (sessionMode === 'pvp') {
        mp.sendSelectDuelist(id, false);
      } else {
        combat.resetDuel(id);
      }
    },
    onConfirmDuelist: (id) => {
      if (sessionMode === 'pvp') {
        audio.playUiConfirm();
        const mySeat = pvpRoom && pvpSeat ? (pvpSeat === 'p1' ? pvpRoom.p1 : pvpRoom.p2) : null;
        const nextReady = mySeat ? !mySeat.ready : true;
        mp.sendSelectDuelist(id, nextReady);
      } else {
        startSoloDuelAs(id);
      }
    },
    onBackToTitle: () => {
      if (sessionMode === 'pvp') {
        audio.playUiBack();
        leavePvpRoomToLobby('Você saiu da sala.');
      } else {
        openTitleScreen(false);
      }
    },
  });

  pauseOverlay = new PauseOverlay(screenRoot, audio, {
    onResume: () => resumeDuel(),
    onRestart: () => startSoloDuelAs(combat.playerDuelistId),
    onChangeCharacter: () => openCharacterSelect(combat.playerDuelistId),
    onBackToTitle: () => {
      if (sessionMode === 'pvp') {
        audio.playUiBack();
        leavePvpRoomToLobby('Você saiu da sala.');
      } else {
        openTitleScreen(false);
      }
    },
  });

  endScreen = new EndScreen(screenRoot, {
    onRematch: () => {
      if (sessionMode === 'pvp') {
        votePvpRematch('same');
      } else {
        startSoloDuelAs(combat.playerDuelistId);
      }
    },
    onChangeCharacter: () => {
      if (sessionMode === 'pvp') {
        votePvpRematch('select');
      } else {
        openCharacterSelect(combat.playerDuelistId);
      }
    },
    onBackToTitle: () => {
      if (sessionMode === 'pvp') {
        audio.playUiBack();
        leavePvpRoomToLobby('Você saiu da sala.');
      } else {
        openTitleScreen(false);
      }
    },
  });

  // Centralized screen-aware keyboard navigation (prevents double-triggering ESC/Enter across layers)
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.repeat) return;

    const typingInLobby = currentScreen === 'LOBBY' && lobbyScreen.isTypingInInput();

    if (e.code === 'KeyM' && !typingInLobby) {
      const nowMuted = audio.toggleMute();
      if (!nowMuted) audio.playUiClick();
      return;
    }

    if (currentScreen === 'TITLE') {
      if (e.code === 'Escape' && titleScreen.isGuideOpen()) {
        e.preventDefault();
        audio.playUiBack();
        titleScreen.setGuideOpen(false);
      } else if ((e.code === 'Enter' || e.code === 'Space') && !titleScreen.isGuideOpen()) {
        e.preventDefault();
        openCharacterSelect(selectedDuelist);
      }
      return;
    }

    if (currentScreen === 'LOBBY') {
      if (e.code === 'Escape') {
        e.preventDefault();
        if (lobbyScreen.isInWaitingRoom()) {
          audio.playUiBack();
          mp.leaveRoom();
          lobbyScreen.setWaitingRoom(null);
        } else {
          openTitleScreen(false);
        }
      }
      return;
    }

    if (currentScreen === 'SELECT') {
      if (e.code === 'Escape') {
        e.preventDefault();
        if (sessionMode === 'pvp') {
          audio.playUiBack();
          leavePvpRoomToLobby('Você saiu da sala.');
        } else {
          openTitleScreen(false);
        }
      } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        selectScreen.select('musashi', true);
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        selectScreen.select('kojirou', true);
      } else if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        const picked = selectScreen.getSelectedId();
        if (sessionMode === 'pvp') {
          const mySeat = pvpRoom && pvpSeat ? (pvpSeat === 'p1' ? pvpRoom.p1 : pvpRoom.p2) : null;
          audio.playUiConfirm();
          mp.sendSelectDuelist(picked, mySeat ? !mySeat.ready : true);
        } else {
          startSoloDuelAs(picked);
        }
      }
      return;
    }

    if (currentScreen === 'DUEL') {
      if (e.code === 'Escape' && combat.duelOutcome === 'FIGHTING') {
        e.preventDefault();
        pauseDuel();
      }
      return;
    }

    if (currentScreen === 'PAUSED') {
      if (e.code === 'Escape') {
        e.preventDefault();
        resumeDuel();
      }
      return;
    }

    if (currentScreen === 'RESULT') {
      if (e.code === 'Enter') {
        e.preventDefault();
        if (sessionMode === 'pvp') {
          votePvpRematch('same');
        } else {
          startSoloDuelAs(combat.playerDuelistId);
        }
      } else if (e.code === 'Escape') {
        e.preventDefault();
        if (sessionMode === 'pvp') {
          audio.playUiBack();
          leavePvpRoomToLobby('Você saiu da sala.');
        } else {
          openTitleScreen(false);
        }
      }
    }
  });

  // Boot cleanly onto the Title Screen over the live moonlit arena
  openTitleScreen(true);

  // Reusable scratch vectors (zero per-frame allocations)
  const moveAxes = new THREE.Vector2();
  const camForward = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const moveWorldDir = new THREE.Vector3();

  engine.start(cameraController.camera, (dt, elapsed, inHitstop) => {
    const isMenuShowcase =
      currentScreen === 'TITLE' || currentScreen === 'LOBBY' || currentScreen === 'SELECT';
    const isSoloPaused = currentScreen === 'PAUSED' && sessionMode === 'solo';

    if (isMenuShowcase) {
      combat.updateShowcase(dt);
      sakuraPetals.update(dt, elapsed);
      arenaBuilder.update(elapsed);
      arenaProps.update(elapsed);
      cameraController.updateShowcase(
        dt,
        elapsed,
        currentScreen === 'SELECT' ? combat.player.position : null,
        currentScreen === 'SELECT' ? 'select' : 'title'
      );
      return;
    }

    if (isSoloPaused) {
      return;
    }

    // Active DUEL, PvP non-pausing menu, or post-finisher RESULT screen
    const canControlNow = currentScreen === 'DUEL' && combat.duelOutcome === 'FIGHTING';
    input.update(inHitstop || !canControlNow ? 0 : dt, cameraController.camera);

    input.getMoveAxes(moveAxes);
    cameraController.getGroundMovementBasis(camForward, camRight);
    moveWorldDir
      .set(0, 0, 0)
      .addScaledVector(camRight, moveAxes.x)
      .addScaledVector(camForward, moveAxes.y);

    const attackPressed = canControlNow ? input.consumeAttack() : false;
    const skillPressed = canControlNow ? input.consumeSkill() : false;
    const npPressed = canControlNow ? input.consumeNp() : false;
    const dashPressed = canControlNow ? input.consumeDash() : false;
    const parryPressed = canControlNow ? input.consumeParry() : false;

    if (combat.combatMode === 'pvp_guest') {
      // Guest sends P2 inputs immediately on button press or at 30Hz for smooth movement/aim
      guestInputSendAccum += inHitstop ? 0.016 : dt;
      const hasDiscreteAction =
        attackPressed || skillPressed || npPressed || dashPressed || parryPressed;
      if (hasDiscreteAction || guestInputSendAccum >= GUEST_INPUT_SEND_INTERVAL_SEC) {
        guestInputSendAccum = 0;
        mp.sendP2Input({
          type: 'p2_input',
          seq: ++guestInputSeq,
          mx: canControlNow ? Math.round(moveWorldDir.x * 1000) / 1000 : 0,
          mz: canControlNow ? Math.round(moveWorldDir.z * 1000) / 1000 : 0,
          ax: Math.round(input.aimWorldPoint.x * 100) / 100,
          az: Math.round(input.aimWorldPoint.z * 100) / 100,
          hasAim: canControlNow && input.hasAimPoint,
          atk: attackPressed,
          skl: skillPressed,
          np: npPressed,
          dsh: dashPressed,
          pry: parryPressed,
        });
      }

      if (!inHitstop) {
        combat.updateRemoteGuest(dt);
        npCutIn.update(dt);
        if (!combat.isInNpCutIn) {
          sakuraPetals.update(dt, elapsed);
        }
      }
    } else {
      // Solo OR PvP Host authoritative simulation
      if (!inHitstop) {
        combat.update(dt, {
          moveWorldDir: canControlNow ? moveWorldDir : moveWorldDir.set(0, 0, 0),
          aimWorldPoint: input.aimWorldPoint,
          hasAimPoint: canControlNow && input.hasAimPoint,
          attackPressed,
          skillPressed,
          npPressed,
          dashPressed,
          parryPressed,
        });

        npCutIn.update(dt);
        if (!combat.isInNpCutIn) {
          sakuraPetals.update(dt, elapsed);
        }
      }

      if (combat.combatMode === 'pvp_host') {
        const events = combat.consumeOutgoingNetEvents();
        if (events.length > 0) {
          mp.sendHostEvents(events);
        }

        hostStateSendAccum += inHitstop ? 0.016 : dt;
        const justFinished = combat.duelOutcome !== 'FIGHTING' && !pvpDuelOverSent;
        if (justFinished || hostStateSendAccum >= HOST_STATE_SEND_INTERVAL_SEC) {
          hostStateSendAccum = 0;
          mp.sendHostState(combat.exportHostStatePacket());
        }

        if (justFinished) {
          pvpDuelOverSent = true;
          const winnerSeat: RoomSeat = combat.duelOutcome === 'VICTORY' ? 'p1' : 'p2';
          mp.sendDuelOver(winnerSeat, combat.duelStats);
        }
      }
    }

    arenaBuilder.update(elapsed);
    arenaProps.update(elapsed);
    cameraController.update(
      inHitstop ? 0.016 : dt,
      combat.localController.position,
      input.aimWorldPoint,
      input.hasAimPoint && currentScreen === 'DUEL',
      combat.rivalController.position
    );

    const snaps = combat.getLocalAndRivalSnapshots();
    hud.update(inHitstop ? 0 : dt, snaps.local, snaps.rival);

    // Handle Victory / Defeat transition with brief cinematic finisher hold (~0.85s)
    if ((currentScreen === 'DUEL' || currentScreen === 'PAUSED') && combat.duelOutcome !== 'FIGHTING') {
      if (currentScreen === 'PAUSED') {
        pauseOverlay.hide();
        currentScreen = 'DUEL';
      }
      input.setCombatEnabled(false);
      resultRevealTimer += inHitstop ? 0.016 : dt;
      if (resultRevealTimer >= RESULT_REVEAL_DELAY_SEC) {
        currentScreen = 'RESULT';
        syncCursorMode();
        audio.stopBattleBgm(0.95);
        const localOutcome = combat.getLocalOutcome();
        const localStats = combat.getLocalDuelStats();
        if (localOutcome === 'VICTORY') {
          audio.playVictoryFanfare();
        } else {
          audio.playDefeatToll();
        }
        if (sessionMode === 'pvp') {
          endScreen.showPvp(
            localOutcome,
            snaps.local,
            snaps.rival,
            localStats,
            pvpLocalName,
            pvpRivalName
          );
          if (pvpRoom && pvpRoom.p1 && pvpRoom.p2 && pvpSeat) {
            const localSeat = pvpSeat === 'p1' ? pvpRoom.p1 : pvpRoom.p2;
            const rivalSeat = pvpSeat === 'p1' ? pvpRoom.p2 : pvpRoom.p1;
            endScreen.updatePvpRematch(localSeat.rematchVote, rivalSeat.rematchVote, rivalSeat.name);
          }
        } else {
          endScreen.show(localOutcome, snaps.local, snaps.rival, localStats);
        }
      }
    }
  });
}

bootstrap();
