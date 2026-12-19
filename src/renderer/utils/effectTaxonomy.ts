export type EffectFamily =
  | 'sepia'
  | 'speedlines'
  | 'snow'
  | 'rain'
  | 'smoke'
  | 'light'
  | 'aura'
  | 'noise'
  | 'blood_stay'
  | 'slash'
  | 'impact'
  | 'explosion'
  | 'burst'

export interface EffectClassification {
  family: EffectFamily
  looping: boolean
  durationSec: number
}

interface EffectTaxonomyRule {
  family: EffectFamily
  looping: boolean
  durationSec: number
  prefixes?: readonly string[]
  keywords?: readonly string[]
  excludeKeywords?: readonly string[]
}

/**
 * Data-driven classification table aligned with the 2,176 `Effect/Talk/*` entries
 * in `asset_storage.json` and 8,897 JP script lifecycle telemetry (`effectStop`/
 * `effectDestroy` vs one-shot usage).
 */
const EFFECT_TAXONOMY_RULES: readonly EffectTaxonomyRule[] = [
  {
    family: 'sepia',
    looping: true,
    durationSec: 0,
    keywords: ['sepia'],
  },
  {
    family: 'speedlines',
    looping: false,
    durationSec: 0.45,
    keywords: ['quickmove'],
  },
  {
    family: 'speedlines',
    looping: true,
    durationSec: 0,
    prefixes: ['bit_talk_40', 'bit_talk_41', 'bit_talk_42', 'bit_talk_43'],
    keywords: ['speedline'],
  },
  {
    family: 'snow',
    looping: true,
    durationSec: 0,
    keywords: ['snow', 'diremond_dust', 'frost', 'frozen'],
  },
  {
    family: 'rain',
    looping: true,
    durationSec: 0,
    keywords: ['rain', 'bubble'],
  },
  {
    family: 'blood_stay',
    looping: true,
    durationSec: 0,
    keywords: ['blood_stay'],
  },
  {
    family: 'noise',
    looping: true,
    durationSec: 0,
    prefixes: ['bit_talk_10'],
    keywords: [
      'noise',
      'security',
      'monitor',
      'hologram',
      'movie_film',
      'comic_noisily',
      'camerashutter',
    ],
  },
  {
    family: 'smoke',
    looping: true,
    durationSec: 0,
    keywords: [
      'fog',
      'sand_dust',
      'haboob',
      'miasma',
      'mist',
      'steam',
      'smoke',
    ],
    excludeKeywords: ['gavel_smoke', 'smoke_pon'],
  },
  {
    family: 'light',
    looping: true,
    durationSec: 0,
    keywords: [
      'radiallight',
      'noble_light',
      'spotlight',
      'light_range',
      'lens_flare',
      'light_loop',
      'sunlight',
      'glowing_sphere',
      'under_light',
    ],
  },
  {
    family: 'aura',
    looping: true,
    durationSec: 0,
    prefixes: [
      'bit_talk_06',
      'bit_talk_11',
      'bit_talk_15',
      'bit_talk_17',
      'bit_talk_21',
      'bit_talk_22',
      'bit_talk_30',
      'bit_talk_32',
      'bit_talk_33',
      'bit_talk_36',
    ],
    keywords: [
      'np_buf',
      'aura',
      'charge_',
      'barrier',
      'shield',
      'summon',
      'petal',
      'cherry',
      'ember',
      'fire',
      'gouka',
      'sparks',
      'brilliant',
      'glitter',
      'starshine',
      'blight_',
      'urd_threads',
      'token_change',
      'suspicious',
      'ereshki',
      'bara',
      'sing_notes',
      'paralysis',
      'cure',
      'warp',
    ],
  },
  {
    family: 'slash',
    looping: false,
    durationSec: 0.65,
    keywords: [
      'slash',
      'kengeki',
      'claw',
      'ichimon',
      'rarrow',
      'arrow',
      'whip',
      'blade',
      'throwing',
    ],
  },
  {
    family: 'impact',
    looping: false,
    durationSec: 0.7,
    prefixes: ['bit_talk_12', 'bit_talk_13', 'bit_talk_14', 'bit_talk_37'],
    keywords: [
      'impact',
      'blow',
      'rubble',
      'voice',
      'atomization',
      'gavel_smoke',
      'water_splash',
      'back_splash',
      'strike',
      'tornado',
      'gale',
      'gust',
      'strongwind',
      'guard',
    ],
  },
  {
    family: 'explosion',
    looping: false,
    durationSec: 0.8,
    prefixes: [
      'bit_talk_07',
      'bit_talk_20',
      'bit_talk_29',
      'bit_talk_35',
      'bit_bolg',
    ],
    keywords: [
      'explosion',
      'shot',
      'beam',
      'magic',
      'pon',
      'lightning',
      'thunder',
      'blood_splash',
      'blood_splatter',
      'muzzle',
      'bomb',
      'shelling',
      'spell',
      'taoism',
    ],
  },
]

function matchesRule(lower: string, rule: EffectTaxonomyRule): boolean {
  if (rule.excludeKeywords?.some((kw) => lower.includes(kw))) {
    return false
  }
  if (rule.prefixes?.some((p) => lower.startsWith(p))) {
    return true
  }
  if (rule.keywords?.some((kw) => lower.includes(kw))) {
    return true
  }
  return false
}

/**
 * Classifies an FGO `Effect/Talk/*` prefab name into a procedural GPU fallback family
 * (`asset_storage.json` lists all 2,176 Talk prefab names, while Unity prefab timelines
 * are not bundled in Atlas Academy static CDN).
 */
export function classifyEffectFamily(name: string): EffectClassification {
  const lower = name.trim().toLowerCase()
  for (const rule of EFFECT_TAXONOMY_RULES) {
    if (matchesRule(lower, rule)) {
      return {
        family: rule.family,
        looping: rule.looping,
        durationSec: rule.durationSec,
      }
    }
  }
  return { family: 'burst', looping: false, durationSec: 0.7 }
}
