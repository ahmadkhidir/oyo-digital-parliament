'use client';

/**
 * The Submission Form's one client boundary (`screens/06-submission-form.md`).
 *
 * It exists for the states a server render cannot carry: the proposal fields appearing and
 * disappearing with the type, the character count beside the free-text field, the submit indicator
 * with every field locked, the offline banner, the browser-restored text, and the leave-page warning
 * the edge cases ask for. With scripting disabled the same markup posts as a plain form to the same
 * server action, every field is present, and the server's own readers decide what is required.
 *
 * The form never derives a validation rule: it states the limits the domain fixes and renders the
 * sentences the page hands it. A failure is associated with the control that produced it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, Notice, type ButtonVariant } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import type { Messages } from '../../../../messages';
import { COST_BAND_VALUES, LIMITS, PILLARS, type SubmissionFields } from '../_lib/fields';
import type { DraftAttachmentView } from '../_lib/attachments';
import { CheckboxField, RadioGroup, SelectField, TextAreaField, TextField } from './field';
import { OfflineNote } from '../../../../components/offline-note';
import { useOffline } from '../../../(entry)/join/_shared/use-offline';
import { UploadField } from './upload-field';

/** The browser snapshot key. It holds the resident's words, never an identifier. */
const LOCAL_KEY = 'odp.submit.local';

type SubmitCopy = Messages['submit'];

/** One post's control, tracked so only the pressed button reads as busy. */
type Intent = 'save' | 'publish';

export interface SubmissionFormProps {
  /** The `C-014` publication action, shared by the enhanced and no-scripting paths. */
  readonly action: (formData: FormData) => void | Promise<void>;
  /** The `C-012` draft action: the Save control's `formAction`, so each control posts its own entry. */
  readonly saveAction: (formData: FormData) => void | Promise<void>;
  readonly copy: SubmitCopy;
  readonly defaults: SubmissionFields;
  /** Field failures already worded by the page, keyed by control id. */
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly idempotencyKey: string;
  /** The out-of-area notice is showing: the resident must confirm before publishing. */
  readonly outOfAreaConfirmation: boolean;
  /** The page found no draft or echo, so a browser snapshot may be restored. */
  readonly restoreLocal: boolean;
  /** The captures the draft already holds, in position order. */
  readonly attachments: readonly DraftAttachmentView[];
  /** Creates or resumes the draft the first upload hangs from (`C-012`). */
  readonly ensureDraft: (
    fields: SubmissionFields,
  ) => Promise<{ readonly draftId: string | null; readonly error: string | null }>;
}

/** The primary and secondary controls, each naming the intent it posts. */
function FormSubmit({
  active,
  pending,
  variant,
  label,
  pendingLabel,
  offlineLabel,
  onClick,
  formAction,
  blocked,
}: {
  readonly active: boolean;
  readonly pending: boolean;
  readonly variant: ButtonVariant;
  readonly label: string;
  readonly pendingLabel: string;
  readonly offlineLabel: string;
  readonly onClick: () => void;
  readonly formAction?: (formData: FormData) => void | Promise<void>;
  readonly blocked: boolean;
}): ReactNode {
  const offline = useOffline();
  const state = active && pending ? 'sending' : offline ? 'offline' : 'rest';
  return (
    <Button
      type="submit"
      formAction={formAction}
      variant={variant}
      isLoading={state === 'sending'}
      disabled={state === 'offline' || (pending && !active) || blocked}
      onClick={onClick}
    >
      {state === 'sending' ? pendingLabel : state === 'offline' ? offlineLabel : label}
    </Button>
  );
}

/** The form body, inside the form element, where the pending state is readable. */
function FormBody({
  copy,
  defaults,
  fieldErrors,
  idempotencyKey,
  outOfAreaConfirmation,
  restoreLocal,
  saveAction,
  attachments,
  ensureDraft,
}: Omit<SubmissionFormProps, 'action'>): ReactNode {
  const { pending } = useFormStatus();
  const [values, setValues] = useState<SubmissionFields>(defaults);
  const [confirmedOutOfArea, setConfirmedOutOfArea] = useState(false);
  const [activeIntent, setActiveIntent] = useState<Intent | null>(null);
  const [restored, setRestored] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [uploadBlocked, setUploadBlocked] = useState(false);
  /** False on the server and before hydration, so the no-scripting form shows both modes' fields. */
  const [enhanced, setEnhanced] = useState(false);
  const restoredOnce = useRef(false);

  useEffect(() => setEnhanced(true), []);

  const set = <K extends keyof SubmissionFields>(key: K, value: SubmissionFields[K]): void => {
    setDirty(true);
    setValues((current) => ({ ...current, [key]: value }));
  };

  /** Creates the draft the first upload needs and carries its identifier into the form. */
  const ensureDraftNow = async (): Promise<{
    readonly draftId: string | null;
    readonly error: string | null;
  }> => {
    const result = await ensureDraft(values);
    if (result.draftId !== null) {
      setValues((current) =>
        current.draftId === result.draftId ? current : { ...current, draftId: result.draftId },
      );
    }
    return result;
  };

  // The browser back / draft-held path: if the server has nothing to restore, the last text this
  // browser held is put back with a notice, never silently. It is a convenience, not a draft: the
  // private draft still lives on the server under `C-012`.
  useEffect(() => {
    if (!restoreLocal || restoredOnce.current) return;
    restoredOnce.current = true;
    try {
      const raw = window.localStorage.getItem(LOCAL_KEY);
      if (raw === null) return;
      const parsed = JSON.parse(raw) as Partial<SubmissionFields>;
      if (typeof parsed.body !== 'string' || parsed.body.trim() === '') return;
      setValues((current) => ({ ...current, ...parsed, draftId: current.draftId }));
      setRestored(true);
    } catch {
      // A browser that refuses storage still has the empty form; nothing was promised.
    }
  }, [restoreLocal]);

  // Keep the browser's own copy in step while the resident types, so a lost connection does not
  // take the words with it. The snapshot is removed when the form posts.
  useEffect(() => {
    if (!dirty) return;
    try {
      const { draftId: _draftId, ...visible } = values;
      void _draftId;
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify(visible));
    } catch {
      // Storage denial is a lost convenience, not a lost form.
    }
  }, [values, dirty]);

  // `screens/06` Edge Cases: browser back with unsaved text offers to keep it.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const proposal = values.type === 'proposal';
  const tooShort =
    values.body.trim().length > 0 && values.body.trim().length < LIMITS.bodyMinimum;

  const controlIds: Readonly<Record<string, string>> = {
    type: 'type',
    body: 'body',
    pillar: 'pillar',
    locationText: 'locationText',
    locationScope: 'outOfArea',
    costBand: 'costBand',
    responsibleAuthority: 'responsibleAuthority',
    containsNamedEntity: 'containsNamedEntity',
  };
  const summary = Object.entries(fieldErrors).filter(
    ([field]) => controlIds[field] !== undefined,
  );

  return (
    <>
      <OfflineNote message={copy.offline} />

      {restored ? (
        <Notice
          tone="info"
          role="status"
          action={
            <Button type="button" variant="ghost" onClick={() => setRestored(false)}>
              {copy.dismissRestored}
            </Button>
          }
        >
          {copy.restoredLocal}
        </Notice>
      ) : null}

      {outOfAreaConfirmation || values.locationScope === 'out_of_state' ? (
        <Notice tone="warning" role="alert" title={copy.outOfArea.heading}>
          {copy.outOfArea.body}
        </Notice>
      ) : null}

      {summary.length === 0 ? null : (
        <Notice tone="error" role="alert" title={copy.errors.heading}>
          <ul className="flex flex-col gap-xs">
            {summary.map(([field, message]) => (
              <li key={field}>
                <a href={`#${controlIds[field] ?? field}`} className="underline underline-offset-2">
                  {message}
                </a>
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <input type="hidden" name="idempotencyKey" value={idempotencyKey} readOnly />
      <input type="hidden" name="draftId" value={values.draftId ?? ''} readOnly />

      <fieldset disabled={pending} className="flex flex-col gap-xl border-0 p-0">
        <RadioGroup
          legend={copy.type.legend}
          name="type"
          value={values.type}
          onChange={(value) => set('type', value)}
          error={fieldErrors['type']}
          choices={[
            { value: 'issue', label: copy.type.issue, hint: copy.type.issueHint },
            { value: 'proposal', label: copy.type.proposal, hint: copy.type.proposalHint },
          ]}
        />

        <div className="flex flex-col gap-xs">
          <TextAreaField
            id="body"
            name="body"
            label={copy.body.label}
            hint={copy.body.hint}
            error={fieldErrors['body']}
            value={values.body}
            onChange={(value) => set('body', value)}
            maxLength={LIMITS.body}
          />
          <p className="text-small text-text-secondary" aria-live="polite">
            {interpolate(copy.body.count, {
              count: values.body.length,
              limit: LIMITS.body,
            })}
          </p>
          {tooShort ? (
            <p className="text-small text-text-secondary">
              {interpolate(copy.body.short, { min: LIMITS.bodyMinimum })}
            </p>
          ) : null}
        </div>

        <SelectField
          id="pillar"
          name="pillar"
          label={copy.pillar.label}
          hint={copy.pillar.hint}
          error={fieldErrors['pillar']}
          value={values.pillar}
          onChange={(value) => set('pillar', value)}
          placeholder={copy.pillar.choose}
          options={PILLARS.map((pillar) => ({
            value: pillar,
            label: copy.pillar.options[pillar],
          }))}
        />

        <TextField
          id="locationText"
          name="locationText"
          label={copy.location.label}
          hint={copy.location.hint}
          error={fieldErrors['locationText']}
          value={values.locationText}
          onChange={(value) => set('locationText', value)}
          maxLength={LIMITS.location}
        />

        <CheckboxField
          id="outOfArea"
          name="outOfArea"
          label={copy.location.outOfAreaLabel}
          hint={copy.location.outOfAreaHint}
          checked={values.locationScope === 'out_of_state'}
          onChange={(checked) => set('locationScope', checked ? 'out_of_state' : 'in_state')}
          error={fieldErrors['locationScope']}
        />

        {values.locationScope === 'out_of_state' ? (
          <CheckboxField
            id="confirmOutOfArea"
            name="confirmOutOfArea"
            label={copy.outOfArea.continue}
            hint={copy.location.outOfAreaHint}
            checked={confirmedOutOfArea}
            onChange={setConfirmedOutOfArea}
          />
        ) : null}

        <fieldset
          className="flex flex-col gap-lg border-0 p-0"
          // The proposal fields are visible on the server and before hydration, so a resident
          // without scripting can still complete a proposal. Once scripting is running, issue mode
          // hides them until the resident switches type; they stay in the DOM either way.
          hidden={enhanced && !proposal}
        >
          <legend className="mb-xs text-body-strong text-text-primary">
            {copy.optionalMarker}
          </legend>
          <SelectField
            id="costBand"
            name="costBand"
            label={copy.costBand.label}
            hint={copy.costBand.hint}
            error={fieldErrors['costBand']}
            value={values.costBand}
            onChange={(value) => set('costBand', value)}
            placeholder={copy.costBand.choose}
            options={COST_BAND_VALUES.map((band) => ({
              value: band,
              label: copy.costBand.options[band],
            }))}
          />
          <TextField
            id="responsibleAuthority"
            name="responsibleAuthority"
            label={copy.authority.label}
            hint={copy.authority.hint}
            error={fieldErrors['responsibleAuthority']}
            value={values.responsibleAuthority}
            onChange={(value) => set('responsibleAuthority', value)}
            maxLength={LIMITS.authority}
          />
        </fieldset>

        <CheckboxField
          id="containsNamedEntity"
          name="containsNamedEntity"
          label={copy.namedEntity.label}
          hint={copy.namedEntity.hint}
          checked={values.containsNamedEntity}
          onChange={(checked) => set('containsNamedEntity', checked)}
          error={fieldErrors['containsNamedEntity']}
        />

        <UploadField
          copy={copy}
          initial={attachments}
          draftId={values.draftId}
          fieldErrors={fieldErrors}
          ensureDraft={ensureDraftNow}
          onDraftId={(draftId) =>
            setValues((current) =>
              current.draftId === draftId ? current : { ...current, draftId },
            )
          }
          onBlockedChange={setUploadBlocked}
        />

      </fieldset>

      <div className="flex flex-wrap items-center gap-md">
        <FormSubmit
          active={activeIntent === 'save'}
          pending={pending}
          variant="secondary"
          label={copy.saveDraft}
          pendingLabel={copy.savingDraft}
          offlineLabel={copy.offlineSubmit}
          onClick={() => setActiveIntent('save')}
          formAction={saveAction}
          blocked={false}
        />
        <FormSubmit
          active={activeIntent === 'publish'}
          pending={pending}
          variant="primary"
          label={copy.publish}
          pendingLabel={copy.publishing}
          offlineLabel={copy.offlineSubmit}
          onClick={() => setActiveIntent('publish')}
          blocked={uploadBlocked}
        />
      </div>
    </>
  );
}

/** The form element: the action, the post and the local-snapshot clear. */
export function SubmissionForm(props: SubmissionFormProps): ReactNode {
  return (
    <form
      action={props.action}
     
      className="flex flex-col gap-xl"
      onSubmit={() => {
        try {
          window.localStorage.removeItem(LOCAL_KEY);
        } catch {
          // Clearing a convenience may fail; the post still stands.
        }
      }}
    >
      <FormBody {...props} />
    </form>
  );
}
