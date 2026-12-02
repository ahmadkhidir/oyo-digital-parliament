/**
 * The Submission Form screen, in every state (`screens/06-submission-form.md`).
 *
 * The page owns the session, the draft, the echo and the outcome; this component renders them as one
 * of the screen's states: the form, the out-of-area confirmation, the Similar Submission sheet, a
 * publication or backing success panel, or the error state. It renders the record header's ward
 * label, the required-field note and the private-draft control, and hands every sentence a translated
 * string. It decides nothing and fetches nothing.
 */
import type { ReactNode } from 'react';
import { Button, Notice, focusRingClasses } from '@odp/ui';
import { getMessages, type LaunchLocale } from '../../../../messages';
import type { SubmissionFields } from '../_lib/fields';
import type { DraftAttachmentView } from '../_lib/attachments';
import type { NoticeView, OutcomePanel } from '../_lib/outcome';
import { SimilarSubmissionSheet } from '../../../../components/similar-submission/similar-submission-sheet';
import { SubmissionForm } from './submission-form';
import { SubmissionOutcome } from './outcome-panel';
import type { SuggestedCandidate } from '../_lib/state-store';

/** The sheet's inputs, when it is open. */
export interface OpenSimilarSheet {
  readonly candidates: readonly SuggestedCandidate[];
  readonly echoKey: string;
  readonly backKeys: readonly string[];
  readonly continueIdempotencyKey: string;
}

export interface SubmitScreenProps {
  readonly locale: LaunchLocale;
  readonly action: (formData: FormData) => void | Promise<void>;
  readonly saveAction: (formData: FormData) => void | Promise<void>;
  readonly backAction: (formData: FormData) => void | Promise<void>;
  readonly continueAction: (formData: FormData) => void | Promise<void>;
  readonly discardAction: (formData: FormData) => void | Promise<void>;
  /** Creates or resumes the draft an upload hangs from (`C-012`). */
  readonly ensureDraft: (
    fields: SubmissionFields,
  ) => Promise<{ readonly draftId: string | null; readonly error: string | null }>;
  /** The record header's ward label, already translated. */
  readonly wardLabel: string;
  /** Whether the ward is confirmed; an unresolved ward links to confirmation. */
  readonly wardResolved: boolean;
  readonly fields: SubmissionFields;
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly idempotencyKey: string;
  readonly draftId: string | null;
  /** The captures the draft already holds, in position order. */
  readonly attachments: readonly DraftAttachmentView[];
  readonly draftRestored: boolean;
  readonly restoreLocal: boolean;
  readonly outOfAreaConfirmation: boolean;
  readonly notice: NoticeView | null;
  readonly panel: OutcomePanel | null;
  readonly sheet: OpenSimilarSheet | null;
  /** The session store or a draft read failed: the form is replaced by a retry. */
  readonly errorState: boolean;
}

/** One whole-attempt notice. */
function AttemptNotice({ notice }: { readonly notice: NoticeView }): ReactNode {
  return (
    <Notice
      tone={notice.tone}
      role={notice.role}
      {...(notice.heading === undefined ? {} : { title: notice.heading })}
      {...(notice.action === undefined
        ? {}
        : {
            action: (
              <a
                href={notice.action.href}
                className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
              >
                {notice.action.label}
              </a>
            ),
          })}
    >
      {notice.message}
    </Notice>
  );
}

/** The page's frame and the state it holds. */
export function SubmitScreen(props: SubmitScreenProps): ReactNode {
  const copy = getMessages(props.locale).submit;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-2xl px-lg py-2xl">
      <div className="grid gap-xl desktop:grid-cols-3">
        <header className="flex flex-col gap-sm desktop:col-span-1">
          <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
          <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
          <p className="max-w-prose text-small text-text-secondary">{copy.requiredNote}</p>
          <p className="text-small text-text-secondary">
            <span className="text-body-strong">{copy.wardLabel}: </span>
            {props.wardResolved ? (
              <span>{props.wardLabel}</span>
            ) : (
              <a href="/join/ward" className="underline underline-offset-2">
                {props.wardLabel}
              </a>
            )}
          </p>
        </header>

        <div className="flex flex-col gap-lg desktop:col-span-2">
          {props.errorState ? (
            <Notice
              tone="error"
              role="alert"
              title={copy.errorHeading}
              action={
                <a
                  href="/submit"
                  className="inline-flex min-h-button items-center underline underline-offset-2"
                >
                  {copy.retry}
                </a>
              }
            >
              {copy.errorBody}
            </Notice>
          ) : null}

          {props.notice === null ? null : <AttemptNotice notice={props.notice} />}

          {props.errorState ? null : props.panel !== null ? (
            <SubmissionOutcome copy={copy} panel={props.panel} />
          ) : props.sheet !== null ? (
            <SimilarSubmissionSheet
              copy={copy}
              fields={props.fields}
              candidates={props.sheet.candidates}
              echoKey={props.sheet.echoKey}
              backKeys={props.sheet.backKeys}
              continueIdempotencyKey={props.sheet.continueIdempotencyKey}
              backAction={props.backAction}
              continueAction={props.continueAction}
            />
          ) : (
            <>
              {props.draftRestored ? (
                <Notice tone="neutral" role="status">
                  {copy.draftRestored}
                </Notice>
              ) : null}
              <SubmissionForm
                action={props.action}
                saveAction={props.saveAction}
                copy={copy}
                defaults={props.fields}
                fieldErrors={props.fieldErrors}
                idempotencyKey={props.idempotencyKey}
                outOfAreaConfirmation={props.outOfAreaConfirmation}
                restoreLocal={props.restoreLocal}
                attachments={props.attachments}
                ensureDraft={props.ensureDraft}
              />
              {props.draftId === null ? null : (
                <form action={props.discardAction} className="flex flex-col gap-xs">
                  <input type="hidden" name="draftId" value={props.draftId} readOnly />
                  <Button type="submit" variant="outline">
                    {copy.discardDraft}
                  </Button>
                  <p className="text-small text-text-secondary">{copy.discardHint}</p>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
