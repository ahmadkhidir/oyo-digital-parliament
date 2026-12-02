/**
 * The Submission Detail's runtime seam (`C-023`, `C-015`, `C-017`, `C-018`, `C-019`, `C-020`,
 * `C-021`, `C-022`).
 *
 * The page composes what it needs once per process and hands each read to the domain's own use
 * case; nothing here opens a hand-written query or decides a rule. Four reads feed the screen:
 *
 * - the public record, through `readSubmissionRecord` and a ports bundle whose write ports refuse,
 *   because a read that reached one would be a defect rather than a silent write;
 * - the ward names the backing spread shows, through the ward reference the identity bundle already
 *   owns;
 * - the viewer's own relation to the record - author, and backing state - through the two reads the
 *   `C-072` boundary already owns: the submission by reference, and the member's latest backing for
 *   it. The public contract deliberately carries neither `authorId` nor a per-viewer backing, so
 *   this is the narrowest read that can answer the screen without widening `C-023`, and it reads no
 *   personal field. Both values stay server-side; only two booleans reach the screen.
 * - the viewer's own comments, because `C-023` shows the public thread only and `FEAT-006` says a
 *   removal is visible in the author's view. The same read marks which public comments the viewer
 *   wrote, so the screen offers withdrawal on exactly those.
 *
 * A store that cannot answer leaves the public record readable: the viewer state is then unknown and
 * the screen falls back to the action's own refusal, which names the same rule.
 */
import {
  createAttachmentRepository,
  createBackingRepository,
  createDiscourseRepository,
  createModerationRepository,
  createSubmissionRepository,
  type Executor,
} from '@odp/db';
import {
  mediaVisibilityForSubmissionStatus,
  readSubmissionRecord,
  type BackingState,
  type ReadSubmissionRecordResult,
  type SubmissionPorts,
  type SubmissionStatus,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import {
  getMyRecordRuntime,
  resolveMyRecordSession,
  readWardName,
  type MyRecordRuntime,
} from '../../../me/_lib/runtime';
import type { DiscussionRelation, MediaView, OwnComment, RemovalView } from './view';

/** The screen's process-wide bundle, which is the identity bundle's own objects. */
export type DetailRuntime = MyRecordRuntime;

/** The signed-in member, the signed-out visit, or a store that could not answer. */
export type DetailSession = Awaited<ReturnType<typeof resolveMyRecordSession>>;

/** The viewer's own relation to one record, resolved without exposing a member identifier. */
export interface ViewerState {
  readonly isAuthor: boolean;
  readonly backing: BackingState | null;
}

/**
 * The process-wide bundle.
 *
 * The platform, the identity ports, the database handle and the ward reference are the identity
 * bundle's own objects, so this screen never opens a second pool.
 */
export function getDetailRuntime(): Promise<DetailRuntime> {
  return getMyRecordRuntime();
}

/** Resolves the member the screen acts for; the record itself is public either way. */
export function resolveDetailSession(token: string | null): Promise<DetailSession> {
  return resolveMyRecordSession(token);
}

/** The recorded ward's name for the header, or `null`. */
export function readDetailWardName(wardId: string | undefined): Promise<string | null> {
  return readWardName(wardId);
}

/**
 * A port whose methods refuse: a public read never reaches a write port.
 *
 * The proxy keeps the bundle type-complete without a wall of per-method stubs, and the error names
 * the missing wiring so a read that escaped its surface is attributable in one line.
 */
function notWiredForRead(effect: string): never {
  throw new Error(`${effect} is not available on the public record read.`);
}

/** The ports one public record read receives (`C-023`). */
export function buildRecordReadPorts(executor: Executor, platform: Platform): SubmissionPorts {
  const submissions = createSubmissionRepository(executor);
  const refusing = new Proxy(
    {},
    { get: (_target, property) => () => notWiredForRead(String(property)) },
  );
  return {
    members: refusing as unknown as SubmissionPorts['members'],
    drafts: refusing as unknown as SubmissionPorts['drafts'],
    submissions,
    records: submissions,
    search: refusing as unknown as SubmissionPorts['search'],
    legalHolds: submissions,
    commitments: submissions,
    idempotency: refusing as unknown as SubmissionPorts['idempotency'],
    rateLimits: refusing as unknown as SubmissionPorts['rateLimits'],
    queuedWrites: refusing as unknown as SubmissionPorts['queuedWrites'],
    audit: refusing as unknown as SubmissionPorts['audit'],
    analytics: refusing as unknown as SubmissionPorts['analytics'],
    clock: platform.clock,
    identifiers: platform.ids,
  };
}

/** The comment page size the screen asks for: the contract's default (`C-023`, `C-001`). */
const COMMENT_PAGE_LIMIT = 20;

/**
 * Reads one submission record by public reference.
 *
 * @param runtime - The process-wide bundle.
 * @param reference - The `ODP-######` reference from the address.
 * @param cursor - The comment page cursor, when the reader followed More comments.
 */
export function readDetailRecord(
  runtime: DetailRuntime,
  reference: string,
  cursor: string | null,
): Promise<ReadSubmissionRecordResult> {
  return readSubmissionRecord(
    { kind: 'public' },
    buildRecordReadPorts(runtime.database.db, runtime.platform),
    {
      reference,
      ...(cursor === null ? {} : { commentCursor: cursor }),
      commentLimit: COMMENT_PAGE_LIMIT,
    },
  );
}

/**
 * Reads whether this member wrote the record and whether they back it.
 *
 * @param runtime - The process-wide bundle.
 * @param memberId - The session member's identifier; compared here and never rendered.
 * @param reference - The record's public reference.
 * @returns The viewer state, or `null` when the record cannot be read.
 */
export async function readViewerState(
  runtime: DetailRuntime,
  memberId: string,
  reference: string,
): Promise<ViewerState | null> {
  try {
    const submissions = createSubmissionRepository(runtime.database.db);
    const submission = await submissions.findByReference(reference);
    if (submission === null) return null;
    const backing = await createBackingRepository(runtime.database.db).findLatestForMember({
      submissionId: submission.id,
      memberId,
    });
    return {
      isAuthor: submission.authorId === memberId,
      backing: backing?.state ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the names of the wards the backing spread names.
 *
 * A ward the reference cannot resolve is left out of the list; the spread's own count still stands,
 * so the reader loses a name and not the fact.
 */
export async function readWardNames(
  runtime: DetailRuntime,
  wardIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const names = new Map<string, string>();
  await Promise.all(
    wardIds.map(async (wardId) => {
      try {
        const ward = await runtime.wards.getById(wardId);
        if (ward !== null && ward !== undefined) names.set(wardId, ward.name);
      } catch {
        // The name is a label; an unreadable reference leaves the row out rather than failing.
      }
    }),
  );
  return names;
}

/** The statuses the public read omits but the author's own view shows (`FEAT-006`, `FEAT-014`). */
const AUTHOR_ONLY_STATUSES: ReadonlySet<string> = new Set([
  'removed',
  'held_for_legal',
  'withdrawn',
]);

/**
 * How many pages of a thread the author's own-comment scan walks.
 *
 * A submission's discussion is small (2,000 members, 600 submissions at launch), and the author's
 * own comment is almost always near the top. The bound keeps one page render from walking a thread
 * that grew without limit; a comment older than this window is not restored, and the bound is
 * stated here rather than pretending the scan is complete.
 */
const OWN_COMMENT_SCAN_PAGES = 10;

/** The page size the scan asks for; `C-001` caps a comment page at fifty. */
const OWN_COMMENT_SCAN_LIMIT = 50;

/** The latest removal on a comment and the rule it cited, worded for the notice. */
async function readRemoval(
  moderation: ReturnType<typeof createModerationRepository>,
  commentId: string,
): Promise<RemovalView | null> {
  const actions = await moderation.moderationActions.listForComment(commentId);
  const removal = [...actions].reverse().find((action) => action.action === 'remove');
  if (removal === undefined) return null;
  if (removal.ruleId === undefined) {
    // A removal with no cited rule is invalid; the notice says so rather than inventing one.
    return { code: null, text: null, reason: removal.reason };
  }
  const rule = await moderation.rules.findById(removal.ruleId);
  return {
    code: rule?.code ?? null,
    text: rule?.text ?? null,
    reason: removal.reason,
  };
}

/**
 * Reads the viewer's own relation to the discussion (`FEAT-006`, `FEAT-014`).
 *
 * The public record carries neither `authorId` nor the hidden comment states, so this is the
 * narrowest read that answers two questions the screen must not guess:
 *
 * - which public comments the viewer wrote, so withdrawal is offered on exactly those;
 * - which of the viewer's comments are removed, held or withdrawn, so the author sees the removal,
 *   its rule and the appeal route the public list deliberately omits.
 *
 * Nothing here reads a member row: a comment names its author by identifier, and only the boolean
 * "this one is yours" and the comment's own words reach the screen.
 *
 * @param runtime - The process-wide bundle.
 * @param memberId - The session's member identifier; compared here and never rendered.
 * @param submissionId - The submission the discussion hangs under.
 * @param publicCommentIds - The comments the public page returned.
 * @returns The relation, or `null` when a store could not answer.
 */
export async function readDiscussionRelation(
  runtime: DetailRuntime,
  memberId: string,
  submissionId: string,
  publicCommentIds: readonly string[],
): Promise<DiscussionRelation | null> {
  try {
    const discourse = createDiscourseRepository(runtime.database.db);
    const moderation = createModerationRepository(runtime.database.db);
    const own = new Set<string>();

    await Promise.all(
      publicCommentIds.map(async (commentId) => {
        const comment = await discourse.comments.findById(commentId);
        if (comment !== null && comment.authorId === memberId) own.add(commentId);
      }),
    );

    const hidden: OwnComment[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < OWN_COMMENT_SCAN_PAGES; page += 1) {
      const read = await discourse.comments.listForSubmission({
        submissionId,
        ...(cursor === undefined ? {} : { cursor }),
        limit: OWN_COMMENT_SCAN_LIMIT,
      });
      for (const comment of read.comments) {
        if (comment.authorId !== memberId) continue;
        if (!AUTHOR_ONLY_STATUSES.has(comment.status)) continue;
        hidden.push({
          id: comment.id,
          body: comment.body,
          createdAt: comment.createdAt,
          status: comment.status as OwnComment['status'],
          removal: comment.status === 'removed' ? await readRemoval(moderation, comment.id) : null,
        });
      }
      if (read.nextCursor === null) break;
      cursor = read.nextCursor;
    }

    return { own, hidden };
  } catch {
    return null;
  }
}

/**
 * Reads a visible submission's media in position order (`C-023`).
 *
 * Only a visible status has media: a withheld, taken-down or out-of-area record renders none, so a
 * read returns an empty list rather than a path that would answer `NOT_FOUND`. A held, failed or
 * still-processing attachment is not part of a visible record either, and is filtered here.
 */
export async function readRecordAttachments(
  runtime: DetailRuntime,
  submissionId: string,
  status: SubmissionStatus,
): Promise<readonly MediaView[]> {
  if (mediaVisibilityForSubmissionStatus(status) !== 'public') return [];
  let rows;
  try {
    rows = await createAttachmentRepository(runtime.database.db).listByParent({ submissionId });
  } catch {
    return [];
  }
  return rows
    .filter(
      (row) =>
        row.processingState === 'processed' &&
        row.scanState === 'clean' &&
        row.deletedAt === undefined,
    )
    .sort((left, right) => left.position - right.position)
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      contentType: row.contentType,
      width: row.width,
      height: row.height,
      durationSeconds: row.durationSeconds ?? null,
      position: row.position,
      description:
        row.kind === 'image' ? (row.altText ?? '') : (row.caption ?? ''),
      thumbnailPath: runtime.platform.mediaStorage.readPath(row.id, 'thumbnail'),
      mediaPath: runtime.platform.mediaStorage.readPath(row.id, 'media'),
      posterPath:
        row.kind === 'video' ? runtime.platform.mediaStorage.readPath(row.id, 'poster') : null,
    }));
}
