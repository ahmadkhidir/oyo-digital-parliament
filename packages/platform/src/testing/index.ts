/**
 * The test doubles, exported through the `./testing` subpath.
 *
 * Never reachable from the package root: production code cannot import a double by accident, and a
 * double cannot ship in the application bundle (`packages/platform/AGENTS.md` Structure).
 *
 * @module testing
 */
export { createFixedClock, type FixedClock } from './fixed-clock.ts';
export {
  createDeterministicIds,
  identifierPortOf,
  type DeterministicIds,
} from './deterministic-ids.ts';
export { createFakeSms, type FakeSms, type ScriptedSmsResult } from './fake-sms.ts';
export { createMemoryObjectStore, type MemoryObjectStore } from './memory-object-store.ts';
export { createMemoryMediaStore, type MemoryMediaStore } from './memory-media-store.ts';
export { createMemoryCache, type MemoryCache } from './memory-cache.ts';
export {
  createFakeMediaProcessor,
  type FakeMediaProcessor,
  type FakeMediaProcessorOptions,
} from './fake-media-processor.ts';
export {
  createFakeContentSafetyScanner,
  type FakeContentSafetyScanner,
} from './fake-content-safety-scanner.ts';
export { smsEnvironment, validEnvironment, mediaEnvironment } from './config-fixture.ts';
export {
  describeCacheStoreContract,
  describeContentSafetyScannerContract,
  describeIdentifierContract,
  describeMediaObjectStoreContract,
  describeMediaProcessorContract,
  describeObjectStorageContract,
  CONTRACT_ATTACHMENT_ID,
  type CacheContractSubject,
  type ContentSafetyScannerContractSubject,
  type MediaProcessorContractSubject,
} from './contracts.ts';
