import { DuelistId, DuelistProfile } from './duelistTypes';
import { MUSASHI_DATA } from './musashi';
import { KOJIROU_DATA } from './kojirou';

export type {
  ArcHitboxSpec,
  ComboHitData,
  DuelistAiHints,
  DuelistId,
  DuelistProfile,
  DuelistRole,
  FifthFormSkillData,
  HitboxSpec,
  KurikaraNpData,
  NoblePhantasmSpec,
  NpStatus,
  RectHitboxSpec,
  SkillSpec,
  TsubameGaeshiNpData,
  TsubameKazeSkillData,
} from './duelistTypes';

export const DUELIST_PROFILES: Record<DuelistId, DuelistProfile> = {
  musashi: MUSASHI_DATA,
  kojirou: KOJIROU_DATA,
};

export function getRivalId(id: DuelistId): DuelistId {
  return id === 'musashi' ? 'kojirou' : 'musashi';
}
