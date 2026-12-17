import type { AudioSideEffect } from '../runtime';
import type { ParsedScript, ScriptCommand, StageState } from '../types';
import { audioCommandGroups, executeAudioCommand } from './audio';
import { cameraCommandGroups, executeCameraCommand } from './camera';
import { charaCommandGroups, executeCharaCommand } from './chara';
import { executeFlowCommand, flowCommandGroups } from './flow';
import type { CommandGroup, CommandParseFn, ParseContext } from './helpers';
import { executeOverlayCommand, overlayCommandGroups } from './overlay';
import { executeSceneCommand, sceneCommandGroups } from './scene';

const ALL_COMMAND_GROUPS: readonly CommandGroup[] = [
  ...sceneCommandGroups,
  ...charaCommandGroups,
  ...cameraCommandGroups,
  ...overlayCommandGroups,
  ...audioCommandGroups,
  ...flowCommandGroups,
];

const COMMAND_PARSE_REGISTRY = new Map<string, CommandParseFn>();
for (const group of ALL_COMMAND_GROUPS) {
  for (const name of group.names) {
    COMMAND_PARSE_REGISTRY.set(name, group.parse);
  }
}

export function parseRegisteredCommand(
  params: string[],
  raw: string,
  lineNumber: number,
  ctx: ParseContext
): ScriptCommand {
  const cmd = params[0] ?? '';
  const handler = COMMAND_PARSE_REGISTRY.get(cmd);
  if (handler) {
    return handler(cmd, params, raw, lineNumber, ctx);
  }

  ctx.unparsedCount++;
  return {
    type: 'UNPARSED',
    lineNumber,
    raw,
    parameters: params,
    gap: {
      level: 'unparsed',
      name: cmd || raw.slice(0, 24),
      reason: 'Unrecognized command syntax',
    },
  };
}

export interface CommandExecutionOutcome {
  handled: boolean;
  jumpPc?: number;
  waitMs?: number;
  waitChannel?: { channel: string; targetCode?: string };
  waitVoice?: boolean;
  waitSe?: string;
  stop?: boolean;
}

export function executeRegisteredCommand(
  cmd: ScriptCommand,
  state: StageState,
  script: ParsedScript,
  masterGender: 'male' | 'female',
  audioEffects: AudioSideEffect[]
): CommandExecutionOutcome {
  if (executeSceneCommand(cmd, state, masterGender)) return { handled: true };
  if (executeCharaCommand(cmd, state, masterGender)) return { handled: true };
  if (executeCameraCommand(cmd, state)) return { handled: true };
  if (executeOverlayCommand(cmd, state)) return { handled: true };
  if (executeAudioCommand(cmd, state, audioEffects, masterGender)) return { handled: true };
  return executeFlowCommand(cmd, state, script, masterGender);
}
