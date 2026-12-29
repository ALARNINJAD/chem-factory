/**
 * Audio barrel — procedural Web Audio SFX + ambience + the app bridge hook.
 */

export {
  AMBIENCE_GAIN,
  MASTER_GAIN,
  SFX_META,
  SFX_NAMES,
  __resetSfxForTests,
  ensureAudioUnlocked,
  isAmbienceRunning,
  isSfxName,
  playSfx,
  startAmbience,
  stopAmbience,
} from "./sfx"
export type { SfxMeta, SfxName } from "./sfx"

export {
  INTERACTIVE_SELECTOR,
  STATION_LAYER_KINDS,
  layerTransitionSfx,
  resolveClickSfx,
  useSfxBridge,
} from "./useSfxBridge"
