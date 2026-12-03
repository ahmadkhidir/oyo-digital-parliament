/**
 * The assisted-intake contract types (`C-058`, `C-059`, `C-095`, `FEAT-004`, `FEAT-015`,
 * `screens/14-assisted-intake.md`).
 *
 * These mirror the frozen wire shapes the contracts name; they are not a second vocabulary. A
 * resident's real name and telephone number travel only inside one request and one stored account;
 * nothing here is rendered on a public surface, a cache key, a log line or an analytics event.
 */
import type { SubmissionFailure, SubmissionFieldReason } from '@odp/domain';

/** The two launch locales a resident's account and messages use (`NFR-045`). */
export type IntakeLocale = 'en-NG' | 'yo-NG';

/** The resident captured at intake (`C-058`, `C-095`, `FEAT-004`). */
export interface IntakeResident {
  /** The author's real name; never published. */
  readonly fullName: string;
  /** E.164 number; a returned number attaches to the existing account, never a second one. `null` when no number is given; no member is created and no submission published without it. */
  readonly telephoneNumber: string | null;
  /** The public name the resident chooses. */
  readonly displayName: string;
  readonly locale: IntakeLocale;
  /** An existing account; `null` when the organiser attests a new one. */
  readonly memberId: string | null;
  /** The resident's real declared age, checked against the 18-to-35 band; never inferred or invented. `null` when not captured; no member is created without it. */
  readonly declaredAge: number | null;
}

/** The resident's separately recorded consent to assisted recording (`FEAT-004`, `C-058`). */
export interface IntakeConsent {
  readonly purpose: 'assisted_recording';
  readonly granted: boolean;
  /** `C-001` instant the organiser recorded the consent. */
  readonly recordedAt: string;
}

/** The submission captured in the resident's own words (`C-058`, `C-014`). */
export interface IntakeSubmissionFields {
  readonly type: 'issue' | 'proposal';
  readonly body: string;
  readonly pillar: string;
  readonly locationText: string;
  readonly locationScope: 'in_state' | 'out_of_state';
  readonly costBand?: string | null;
  readonly responsibleAuthority?: string | null;
  /** The named-person/company allegation declaration; holds the submission for legal review. */
  readonly containsNamedEntity: boolean;
  readonly wardId: string;
  /** Original `C-001` submission time; preserved across offline replay (`NFR-008`). */
  readonly submittedAt: string;
}

/** The `C-058` request. */
export interface RecordAssistedIntakeInput {
  /** The organiser's own intake item id; `C-059` and `C-072` idempotency key. */
  readonly clientRecordId: string;
  /** The organiser's intake draft created or resumed through `C-095`; absent with no capture. */
  readonly draftId?: string | null;
  readonly resident: IntakeResident;
  readonly consent: IntakeConsent;
  readonly submission: IntakeSubmissionFields;
  /** Ordered captures uploaded through `C-094`; required naming every one the draft holds. */
  readonly attachmentIds?: readonly string[] | null;
}

/** One attachment as `C-058` reports it. */
export interface IntakeAttachment {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly position: number;
  readonly scanState: 'pending' | 'clean' | 'held';
}

/** The `C-058` 201 data. */
export interface RecordAssistedIntakeOk {
  readonly ok: true;
  readonly data: {
    readonly submission: {
      readonly id: string;
      readonly reference: string;
      readonly authorId: string;
      readonly recorderId: string;
      readonly wardId: string;
      readonly status: string;
      readonly source: 'assisted_intake';
      readonly submittedAt: string;
      readonly attachments: readonly IntakeAttachment[];
      readonly legalReviewId?: string;
    };
    readonly account: { readonly created: boolean; readonly verificationMethod: 'organiser_attestation' | 'self_code' };
    readonly consent: { readonly id: string; readonly purpose: 'assisted_recording'; readonly granted: true };
    readonly referenceSlip: { readonly reference: string; readonly wardName: string; readonly recordedAt: string };
  };
}

/** The `C-058` 202 allowance-exceeded answer. */
export interface RecordAssistedIntakeHeld {
  readonly ok: true;
  readonly data: {
    readonly held: true;
    readonly submissionDraft: {
      readonly id: string;
      readonly status: 'held_for_review';
      readonly heldReason: string;
      readonly expiresAt: string;
      readonly attachmentIds: readonly string[];
    };
    readonly referenceIssued: false;
  };
}

/** The `C-058` result, or a `C-001` refusal. */
export type RecordAssistedIntakeResult = RecordAssistedIntakeOk | RecordAssistedIntakeHeld | SubmissionFailure;

/** A `C-058`/`C-059` field token. */
export type IntakeFieldReason = SubmissionFieldReason;

/** The held reason the allowance names (`C-058`, `FEAT-004`). */
export const ASSISTED_ALLOWANCE_HELD_REASON =
  'Daily recording allowance of 40 submissions for this ward exceeded.' as const;

/** The fixed assisted-intake allowance: forty submissions per ward per day (`FEAT-004`, `NFR-027`). */
export const ASSISTED_DAILY_ALLOWANCE = 40 as const;
