/// <reference types="vite/client" />
import { DuelistId } from '../data/duelistProfiles';

export interface DuelistUiMeta {
  id: DuelistId;
  kanji: string;
  classTag: string;
  weaponLabel: string;
  theme: 'crimson' | 'violet';
  accentHex: string;
  portraitImage: string;
  heroImage: string;
  cutInImage: string;
  quote: string;
  playstyle: string;
  stats: {
    speedPct: number;
    speedText: string;
    reachPct: number;
    reachText: string;
    pressurePct: number;
    pressureText: string;
  };
  kit: {
    comboSummary: string;
    parrySummary: string;
    skillSummary: string;
    npSummary: string;
  };
}

export const DUELIST_UI_META: Record<DuelistId, DuelistUiMeta> = {
  musashi: {
    id: 'musashi',
    kanji: '宮本 武蔵',
    classTag: 'SABER · NITEN ICHIRYŪ',
    weaponLabel: 'Duas Katanas (Fogo & Água)',
    theme: 'crimson',
    accentHex: '#ffca4b',
    portraitImage: 'assets/ui/musashi_hud_portrait.jpg',
    heroImage: 'assets/ui/musashi_hero.jpg',
    cutInImage: 'assets/ui/musashi_np_cutin.jpg',
    quote: '“Duas lâminas, um único instante — corte até alcançar o vazio!”',
    playstyle: 'Pressão agressiva em curta distância com combos velozes e ecos duplos.',
    stats: {
      speedPct: 92,
      speedText: '6.4 m/s · Alta',
      reachPct: 58,
      reachText: '2.5–2.9m · Curto-Médio',
      pressurePct: 95,
      pressureText: 'Hit Duplo · Pressão',
    },
    kit: {
      comboSummary: '3 cortes rápidos de Fogo, Água e "X" duplo (-6 / -6 / -9 postura).',
      parrySummary: 'Aparar Cruzado: anula 100%, ganha +25 postura e abre contra-ataque.',
      skillSummary: 'Avanço cortante + 4.5s de eco espiritual (hit duplo +40% dano).',
      npSummary: 'Faixa colossal de 4 cortes celestiais (10m) com quebra de postura garantida.',
    },
  },
  kojirou: {
    id: 'kojirou',
    kanji: '佐々木 小次郎',
    classTag: 'ASSASSIN · MONOHOSHIZAO',
    weaponLabel: 'Nodachi Longa (~2.0m)',
    theme: 'violet',
    accentHex: '#c4b5fd',
    portraitImage: 'assets/ui/kojirou_hud_portrait.jpg',
    heroImage: 'assets/ui/kojirou_hero.jpg',
    cutInImage: 'assets/ui/kojirou_np_cutin.jpg',
    quote: '“Não há andorinha capaz de escapar de três lâminas no mesmo instante.”',
    playstyle: 'Controle cirúrgico de distância com varreduras amplas e estocada extrema.',
    stats: {
      speedPct: 78,
      speedText: '5.6 m/s · Média-Alta',
      reachPct: 98,
      reachText: '3.9–4.8m · Extremo',
      pressurePct: 86,
      pressureText: 'Espaçamento · Precisão',
    },
    kit: {
      comboSummary: 'Varredura ampla, corte inverso e Estocada do Vento de 4.8m (-7/-7/-10).',
      parrySummary: 'Desvio da Lâmina Longa: apara e empurra o rival à distância ideal.',
      skillSummary: 'Passo deslizante fluido projetando 2 ondas cortantes de vento (6.0m).',
      npSummary: 'Gaiola dimensional de 3 cortes simultâneos (3x dano no centro + Stun).',
    },
  },
};

export function resolveUiAsset(relativePath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${relativePath}`;
}

const preloadedImages: HTMLImageElement[] = [];

export function preloadAllUiAssets(): void {
  if (preloadedImages.length > 0) return;
  const paths = [
    DUELIST_UI_META.musashi.portraitImage,
    DUELIST_UI_META.musashi.heroImage,
    DUELIST_UI_META.musashi.cutInImage,
    DUELIST_UI_META.kojirou.portraitImage,
    DUELIST_UI_META.kojirou.heroImage,
    DUELIST_UI_META.kojirou.cutInImage,
  ];
  for (const relPath of paths) {
    const img = new Image();
    img.src = resolveUiAsset(relPath);
    preloadedImages.push(img);
  }
}

/**
 * Bold Graphic Ink Cartoon inline SVG icons (thick #0b0c12 strokes, high-contrast flat fills).
 */
export const UI_ICONS = {
  attack: `
    <svg viewBox="0 0 40 40" class="ability-svg" aria-hidden="true">
      <path d="M7 33 C11 22, 20 12, 34 6 C28 16, 20 26, 13 34 Z" fill="#ffdf73" stroke="#0b0c12" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M12 28 L31 9" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M6 34 L12 28 M9 25 L15 31" stroke="#0b0c12" stroke-width="3" stroke-linecap="round"/>
    </svg>
  `,
  parry: `
    <svg viewBox="0 0 40 40" class="ability-svg" aria-hidden="true">
      <path d="M7 31 L31 7" stroke="#f4f5fb" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M7 31 L31 7" stroke="#0b0c12" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M33 31 L9 7" stroke="#ffca4b" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M20 4 L22.5 14.5 L33 17 L22.5 19.5 L20 30 L17.5 19.5 L7 17 L17.5 14.5 Z" fill="#fff3b0" stroke="#0b0c12" stroke-width="2.2" stroke-linejoin="round"/>
    </svg>
  `,
  dash: `
    <svg viewBox="0 0 40 40" class="ability-svg" aria-hidden="true">
      <path d="M5 13 H22 L18 7 L35 19 L18 31 L22 25 H5 L11 19 Z" fill="#59d5ff" stroke="#0b0c12" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M6 19 H26" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
    </svg>
  `,
  fifth_form: `
    <svg viewBox="0 0 40 40" class="ability-svg" aria-hidden="true">
      <path d="M6 27 C12 13, 22 8, 35 7 C26 15, 20 22, 13 31 Z" fill="#ff4d3d" stroke="#0b0c12" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M11 33 C17 20, 26 15, 36 14 C29 22, 23 28, 17 35 Z" fill="#59d5ff" stroke="#0b0c12" stroke-width="2.4" stroke-linejoin="round"/>
      <circle cx="29" cy="11" r="3.4" fill="#ffdf73" stroke="#0b0c12" stroke-width="2"/>
    </svg>
  `,
  tsubame_kaze: `
    <svg viewBox="0 0 40 40" class="ability-svg" aria-hidden="true">
      <path d="M6 26 C12 12, 25 7, 35 11 C27 16, 20 21, 14 29 Z" fill="#a78bfa" stroke="#0b0c12" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M10 33 C16 22, 26 18, 35 21 C28 26, 22 30, 16 35 Z" fill="#eef2ff" stroke="#0b0c12" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M5 17 C11 14, 15 10, 19 6" stroke="#d8b4fe" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  `,
  kurikara_tensho: `
    <svg viewBox="0 0 44 44" class="ability-svg np-svg" aria-hidden="true">
      <circle cx="22" cy="22" r="16" fill="#2c1018" stroke="#ffca4b" stroke-width="2.6"/>
      <path d="M8 31 L34 9 L36 14 L12 35 Z" fill="#ff3b2f" stroke="#0b0c12" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M11 36 L37 15 L35 20 L15 37 Z" fill="#ffdf6b" stroke="#0b0c12" stroke-width="2" stroke-linejoin="round"/>
      <path d="M7 22 L28 6 L24 13 L9 25 Z" fill="#59d5ff" stroke="#0b0c12" stroke-width="2" stroke-linejoin="round"/>
      <path d="M22 4 L24.5 11 L22 14 L19.5 11 Z" fill="#fff5c0" stroke="#0b0c12" stroke-width="1.8"/>
    </svg>
  `,
  tsubame_gaeshi: `
    <svg viewBox="0 0 44 44" class="ability-svg np-svg" aria-hidden="true">
      <circle cx="22" cy="22" r="16" fill="#17132b" stroke="#d8b4fe" stroke-width="2.6"/>
      <path d="M6 22 L38 22" stroke="#ffffff" stroke-width="4.2" stroke-linecap="round"/>
      <path d="M12 7 L32 37" stroke="#c4b5fd" stroke-width="4" stroke-linecap="round"/>
      <path d="M32 7 L12 37" stroke="#9b7cff" stroke-width="4" stroke-linecap="round"/>
      <circle cx="22" cy="22" r="4.5" fill="#ffffff" stroke="#0b0c12" stroke-width="2.2"/>
    </svg>
  `,
  sealed: `
    <svg viewBox="0 0 44 44" class="ability-svg np-svg" aria-hidden="true">
      <rect x="11" y="19" width="22" height="17" rx="2" fill="#2c324a" stroke="#0b0c12" stroke-width="3"/>
      <path d="M16 19 V14 C16 10, 28 10, 28 14 V19" fill="none" stroke="#9ea7c2" stroke-width="3.2" stroke-linecap="round"/>
      <line x1="8" y1="36" x2="36" y2="8" stroke="#e63946" stroke-width="3.5" stroke-linecap="round"/>
    </svg>
  `,
  pause: `
    <svg viewBox="0 0 24 24" class="mini-svg" aria-hidden="true">
      <rect x="5" y="4" width="5" height="16" fill="currentColor" stroke="#0b0c12" stroke-width="1.6"/>
      <rect x="14" y="4" width="5" height="16" fill="currentColor" stroke="#0b0c12" stroke-width="1.6"/>
    </svg>
  `,
} as const;
