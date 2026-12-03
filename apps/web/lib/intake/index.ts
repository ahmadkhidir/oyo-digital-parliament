/**
 * Assisted intake (`C-058`, `C-059`, `C-094`, `C-095`, `FEAT-004`, `FEAT-015`,
 * `screens/14-assisted-intake.md`).
 */
export * from './types';
export * from './failure';
export { buildIntakePorts, type IntakePorts, type IntakeDatabase } from './ports';
export { recordAssistedIntake, type IntakeCaller, type WardNameReader } from './publish';
export { replayIntakeBatch, REPLAY_BATCH_MAX, type ReplayBatchInput, type ReplayBatchOk, type ReplayItem, type ReplayResult, type ReplayOutcome } from './replay';
export { reserveIntakeDraft, discardIntakeDraft, type ReserveIntakeDraftInput, type ReserveIntakeDraftOk } from './drafts';
export { consumeAssistedAllowance, type AllowanceRuntime, type AllowanceOutcome } from './allowance';
export { readResident, resolveIntakeMember, memberRefusal, type ResolvedMember } from './member';
