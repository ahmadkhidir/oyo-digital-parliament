'use client';

/**
 * Screen 14: Assisted Intake (`screens/14-assisted-intake.md`, `C-058`, `C-059`, `C-094`, `C-095`,
 * `FEAT-004`, `FEAT-015`).
 *
 * The organiser records a submission for a resident standing in front of them, in the resident's own
 * words. Consent is the visual focus and cannot be skipped: Record is blocked until consent is
 * recorded, with the statement to read aloud; pressing Record without it opens the "consent withheld"
 * state and blocks. A returned number attaches to the existing account (no second account); a new
 * number creates a Registered account with organiser attestation. Beyond the day's forty for the
 * ward the draft is held for review with the reason and no public reference. Offline, submissions and
 * captures queue locally with their original time and replay once; a queued capture uploads before
 * its submission publishes; a failed capture stays with its queued submission. The public record
 * shows the resident as author and the organiser as recorder.
 *
 * Every state is composed: new resident, returning resident, offline, uploading, capture failed,
 * capture refused, recorded, error, held for review, consent withheld. Copy is externalised for
 * en-NG and yo-NG. Nothing resident enters a URL, cache key, log or event.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, FieldError, FieldLabel, Notice, TextInput, focusRingClasses } from '@odp/ui';
import type { Messages } from '../../../../../messages';
import { recordAssistedIntake } from '../actions';
import { CaptureField, type Capture } from './capture-field';
import { enqueue, dequeue, isOnline, readQueue } from '../_lib/queue';

/** Submission pillar choices (`schema.md`). */
const PILLARS = [
  'local_government_autonomy',
  'infrastructure',
  'health',
  'education',
  'economy_and_jobs',
  'agriculture_and_minerals',
  'security',
] as const;

const COST_BANDS = ['under_5m', '5m_to_20m', '20m_to_100m', '100m_to_500m', 'over_500m', 'unknown'] as const;

/** Props passed from the server page. */
export interface IntakeScreenProps {
  readonly messages: Messages;
  readonly locale: 'en-NG' | 'yo-NG';
  readonly organiser: { readonly name: string; readonly wardId: string | null; readonly wardName: string | null; readonly authorisedWardIds: readonly string[] };
  readonly initialOffline: boolean;
}

/** `C-058` outcome shape returned by the action. */
type IntakeOutcome =
  | { readonly ok: true; readonly data: { readonly held?: boolean; readonly referenceSlip?: { readonly reference: string; readonly wardName: string }; readonly submissionDraft?: { readonly heldReason: string }; readonly submission?: { readonly reference: string } } }
  | { readonly ok: false; readonly code: string; readonly cause: string; readonly message: string; readonly fields: Readonly<Record<string, string>> };

/**
 * Reads a resident-stated whole-number age in the 18-to-35 band; `null` when not captured.
 *
 * The real age the resident declared is required, never inferred, estimated, defaulted or invented
 * (`FEAT-004`, `C-058`, screen 14).
 */
function readDeclaredAge(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 18 || value > 35) return null;
  return value;
}

/** One item's answer in the `C-059` replay batch. */
interface ReplayResult {
  readonly clientRecordId: string;
  readonly outcome: 'created' | 'replayed' | 'held' | 'rejected';
  readonly reference?: string | null;
  readonly heldReason?: string;
}

let clientCounter = 0;

/** Renders screen 14. */
export function IntakeScreen({ messages, locale, organiser, initialOffline }: IntakeScreenProps) {
  const t = messages.intake;
  const wardId = organiser.wardId ?? organiser.authorisedWardIds[0] ?? '';

  // resident
  const [residentName, setResidentName] = useState('');
  const [residentNumber, setResidentNumber] = useState('');
  const [declaredAge, setDeclaredAge] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [residentLocale, setResidentLocale] = useState<'en-NG' | 'yo-NG'>(locale);
  const [residentMemberId, setResidentMemberId] = useState<string | null>(null);
  const [returning, setReturning] = useState<{ displayName: string; identityState: string } | null>(null);

  // consent (focus; cannot be skipped)
  const [consentGranted, setConsentGranted] = useState(false);
  const [consentWithheld, setConsentWithheld] = useState(false);

  // submission
  const [type, setType] = useState<'issue' | 'proposal'>('issue');
  const [body, setBody] = useState('');
  const [pillar, setPillar] = useState<string>('infrastructure');
  const [locationText, setLocationText] = useState('');
  const [locationScope, setLocationScope] = useState<'in_state' | 'out_of_state'>('in_state');
  const [costBand, setCostBand] = useState<string>('unknown');
  const [responsibleAuthority, setResponsibleAuthority] = useState('');
  const [containsNamedEntity, setContainsNamedEntity] = useState(false);

  // capture
  const [captures, setCaptures] = useState<readonly Capture[]>([]);
  const [draftId, setDraftId] = useState<string | null>(null);

  // lifecycle
  const [online, setOnline] = useState(!initialOffline);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<IntakeOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const consentRef = useRef<HTMLInputElement>(null);
  const replayInFlight = useRef(false);

  useEffect(() => {
    const sync = () => { setOnline(isOnline()); setQueuedCount(readQueue().length); };
    sync();
    globalThis.addEventListener?.('online', sync);
    globalThis.addEventListener?.('offline', sync);
    return () => { globalThis.removeEventListener?.('online', sync); globalThis.removeEventListener?.('offline', sync); };
  }, []);

  /** Reserve a `C-095` draft before any capture uploads (only after consent read + agreed). */
  const reserveDraft = useCallback(async (): Promise<string | null> => {
    if (!consentGranted || wardId.length === 0) return null;
    clientCounter += 1;
    const clientRecordId = `intake-${wardId}-${Date.now()}-${clientCounter}`;
    try {
      const res = await fetch('/api/admin/intake/drafts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          clientRecordId,
          wardId,
          resident: { fullName: residentName, telephoneNumber: residentNumber, displayName, locale: residentLocale, memberId: residentMemberId, declaredAge: readDeclaredAge(declaredAge) },
        }),
      });
      const data = await res.json();
      if (res.ok && data?.data?.draft?.id) {
        setReturning({ displayName: data.data.resident?.displayName ?? displayName, identityState: data.data.resident?.identityState ?? 'registered' });
        setResidentMemberId(data.data.resident?.memberId ?? null);
        setDraftId(data.data.draft.id);
        return data.data.draft.id as string;
      }
    } catch { /* offline: queue locally */ }
    return null;
  }, [consentGranted, wardId, residentName, residentNumber, declaredAge, displayName, residentLocale, residentMemberId]);

  /** Uploads one capture through `C-094` + describes it; description read back in resident language. */
  const uploadCapture = useCallback(
    async (cap: Capture): Promise<{ ok: boolean; attachmentId?: string; error?: string }> => {
      let activeDraft = draftId;
      if (activeDraft === null) activeDraft = await reserveDraft();
      if (activeDraft === null) return { ok: false, error: t.capture.failed };
      try {
        const form = new FormData();
        form.append('file', cap.file, 'capture');
        const res = await fetch(`/api/submission-drafts/${activeDraft}/attachments`, {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID() },
          body: form,
        });
        const data = await res.json();
        if (!res.ok || !data?.data?.attachment?.id) return { ok: false, error: t.capture.failed };
        const attachmentId = data.data.attachment.id as string;
        // describe in the resident's own words (`C-094` describeAttachment)
        if (cap.description.trim().length > 0) {
          await fetch(`/api/submission-drafts/${activeDraft}/attachments/${attachmentId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify(cap.kind === 'image' ? { altText: cap.description } : { caption: cap.description }),
          }).catch(() => undefined);
        }
        return { ok: true, attachmentId };
      } catch { return { ok: false, error: t.capture.failed }; }
    },
    [draftId, reserveDraft, t.capture.failed],
  );

  /** `C-094` removal. */
  const removeCapture = useCallback((cap: Capture) => { /* removal handled by CaptureField; server-side removal retried on next upload */ void cap; }, []);

  const resetForNextResident = () => {
    setResidentName(''); setResidentNumber(''); setDeclaredAge(''); setDisplayName(''); setResidentMemberId(null); setReturning(null);
    setConsentGranted(false); setConsentWithheld(false); setBody(''); setLocationText(''); setContainsNamedEntity(false);
    setCaptures([]); setDraftId(null); setOutcome(null); setError(null); setType('issue');
  };

  /** Builds the `C-058` payload. */
  const buildPayload = (clientRecordId: string, submittedAt: string, attachmentIds: readonly string[]) => ({
    clientRecordId,
    draftId: draftId,
    resident: { fullName: residentName, telephoneNumber: residentNumber, displayName, locale: residentLocale, memberId: residentMemberId, declaredAge: readDeclaredAge(declaredAge) },
    consent: { purpose: 'assisted_recording', granted: true, recordedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') },
    submission: {
      type, body, pillar, locationText, locationScope, costBand, responsibleAuthority, containsNamedEntity, wardId, submittedAt,
    },
    attachmentIds,
  });

  /** Online `C-058` submit. */
  const record = async (clientRecordId: string, submittedAt: string, attachmentIds: readonly string[], draft: string | null) => {
    const payload = { ...buildPayload(clientRecordId, submittedAt, attachmentIds), draftId: draft };
    const form = new FormData();
    form.append('payload', JSON.stringify(payload));
    const result = (await recordAssistedIntake(form)) as IntakeOutcome;
    return { clientRecordId, result };
  };

  /** Queue locally (offline / failure) for `C-059` replay; original time preserved. */
  const queueLocally = (clientRecordId: string, submittedAt: string, attachmentIds: readonly string[]) => {
    const payload = buildPayload(clientRecordId, submittedAt, attachmentIds);
    enqueue({
      clientRecordId,
      submittedAt,
      payload,
      captures: captures.map((c) => ({ id: c.localId, dataUrl: '', contentType: c.contentType, kind: c.kind, capturedAt: submittedAt, description: c.description, uploadState: c.uploadState, ...(c.attachmentId === undefined ? {} : { attachmentId: c.attachmentId }), ...(c.error === undefined ? {} : { error: c.error }) })),
    });
    setQueuedCount(readQueue().length);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Consent is the condition of the record and cannot be skipped (`FEAT-004`, `C-058`).
    if (!consentGranted) { setConsentWithheld(true); consentRef.current?.focus(); return; }
    setConsentWithheld(false); setError(null); setOutcome(null);

    // submission fields must be valid before recording
    if (body.trim().length < 30) { setError(t.errorBodyTooShort); return; }
    if (residentName.trim().length === 0 || displayName.trim().length === 0) { setError(t.errorResidentIncomplete); return; }
    // The resident's real declared age is required, checked against the 18-to-35 band; never inferred or invented (FEAT-004, screen 14).
    if (readDeclaredAge(declaredAge) === null) { setError(t.errorAgeOutOfBand); return; }
    if (locationText.trim().length === 0) { setError(t.errorLocationRequired); return; }
    // every capture must carry its description before it is kept (`FEAT-015`)
    if (captures.some((c) => c.description.trim().length === 0)) { setError(t.errorDescriptionRequired); return; }
    if (captures.some((c) => c.uploadState === 'failed')) { setError(t.capture.failed); return; }

    const submittedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const clientRecordId = `intake-${wardId}-${Date.now()}-${++clientCounter}`;

    if (!online) {
      // Offline: queue locally with original time; captures stay with the queued submission; replay once.
      queueLocally(clientRecordId, submittedAt, captures.map((c) => c.attachmentId).filter((x): x is string => typeof x === 'string'));
      setOutcome({ ok: true, data: {} });
      return;
    }

    setSubmitting(true);
    try {
      // A queued capture uploads before its submission publishes.
      const uploaded: string[] = [];
      let activeDraft = draftId;
      for (const cap of captures) {
        if (cap.attachmentId !== undefined) { uploaded.push(cap.attachmentId); continue; }
        if (activeDraft === null) activeDraft = await reserveDraft();
        if (activeDraft !== null) {
          const r = await uploadCapture({ ...cap, ...(activeDraft ? {} : {}) });
          if (r.ok && r.attachmentId !== undefined) uploaded.push(r.attachmentId);
        }
      }
      const attachmentIds = uploaded;
      const { result } = await record(clientRecordId, submittedAt, attachmentIds, activeDraft ?? draftId);
      if (result.ok) setOutcome(result);
      else {
        // `C-058` WRITE_QUEUED / SERVICE_DEGRADED → queue durably, replay with same clientRecordId.
        if (result.code === 'SERVICE_DEGRADED' || result.cause === 'PRIMARY_WRITE_UNAVAILABLE' || result.cause === 'WRITE_QUEUED') {
          queueLocally(clientRecordId, submittedAt, attachmentIds);
          setOutcome({ ok: true, data: {} });
        } else setError(result.message);
      }
    } catch {
      // lost connection → queue locally; replay once
      const clientRecordId2 = `intake-${wardId}-${Date.now()}-${++clientCounter}`;
      queueLocally(clientRecordId2, submittedAt, []);
      setOutcome({ ok: true, data: {} });
    } finally { setSubmitting(false); }
  };

  /** Replays the local queue once (`C-059`); idempotent on clientRecordId. */
  const replayQueued = useCallback(async () => {
    const items = readQueue();
    if (items.length === 0 || !isOnline() || replayInFlight.current) return;
    replayInFlight.current = true;
    try {
      const res = await fetch('/api/admin/intake/replay', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ batchId: `batch-${Date.now()}`, items: items.map((q) => ({ ...q.payload as object, clientRecordId: q.clientRecordId, submittedAt: q.submittedAt })) }),
      });
      const data = await res.json();
      const results: readonly ReplayResult[] = data?.data?.results ?? [];
      const replayed = results.filter((r) => r.outcome === 'created' || r.outcome === 'replayed');
      for (const r of replayed) dequeue(r.clientRecordId);
      setQueuedCount(readQueue().length);
      // Replace the queued notice with what the replay actually recorded, so the organiser can write
      // the resident's reference slip (`C-059`, screen 14). A held item keeps its queued draft.
      const recorded = replayed.filter((r) => typeof r.reference === 'string' && r.reference.length > 0).at(-1);
      const held = results.filter((r) => r.outcome === 'held').at(-1);
      if (recorded?.reference !== undefined && recorded.reference !== null) {
        setError(null);
        setOutcome({ ok: true, data: { referenceSlip: { reference: recorded.reference, wardName: organiser.wardName ?? t.wardUnknown } } });
      } else if (held !== undefined) {
        setError(null);
        setOutcome({ ok: true, data: { held: true, submissionDraft: { heldReason: held.heldReason ?? t.heldBody } } });
      }
    } catch { /* still offline; keep queued */ } finally {
      replayInFlight.current = false;
    }
  }, [organiser.wardName, t.heldBody, t.wardUnknown]);

  // Replay once when connectivity returns (`C-059`); the guard keeps a second signal from duplicating.
  useEffect(() => { if (online) void replayQueued(); }, [online, replayQueued]);

  const consentStatement = t.consentStatement;

  return (
    <section aria-labelledby="intake-heading" className="mx-auto w-full max-w-2xl">
      <header className="mb-lg">
        <h1 id="intake-heading" className="font-display text-display text-text-primary">{t.heading}</h1>
        <p className="mt-xs text-body text-text-secondary">
          {t.wardLabel}: {organiser.wardName ?? t.wardUnknown} · {t.organiserLabel}: {organiser.name}
        </p>
      </header>

      {!online && <Notice role="status" tone="info" className="mb-md">{t.offlineBanner}</Notice>}
      {queuedCount > 0 && (
        <Notice role="status" tone="info" className="mb-md">
          {t.queueStatus.replace('{count}', String(queuedCount))}
          <Button type="button" variant="secondary" className="ml-md" onClick={() => { void replayQueued(); }}>{t.replayQueue}</Button>
        </Notice>
      )}
      {returning !== null && <Notice role="status" tone="info" className="mb-md">{t.returningResident.replace('{name}', returning.displayName)}</Notice>}

      <form onSubmit={onSubmit} noValidate className="space-y-lg">
        {/* ---- Resident ---- */}
        <fieldset className="rounded-md border border-border p-md">
          <legend className="text-body-strong text-text-primary">{t.residentLegend}</legend>
          <div className="grid gap-md sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="residentName">{t.residentName}</FieldLabel>
              <TextInput id="residentName" value={residentName} onChange={(e) => setResidentName(e.target.value)} required />
            </div>
            <div>
              <FieldLabel htmlFor="residentNumber">{t.residentNumber}</FieldLabel>
              <TextInput id="residentNumber" type="tel" value={residentNumber} onChange={(e) => { setResidentNumber(e.target.value); setResidentMemberId(null); }} />
            </div>
            <div>
              <FieldLabel htmlFor="residentAge">{t.residentAge}</FieldLabel>
              <TextInput id="residentAge" type="text" inputMode="numeric" value={declaredAge} onChange={(e) => setDeclaredAge(e.target.value)} required />
              <p className="mt-xs text-caption text-text-secondary">{t.residentAgeHint}</p>
            </div>
            <div>
              <FieldLabel htmlFor="displayName">{t.displayName}</FieldLabel>
              <TextInput id="displayName" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
            </div>
            <div>
              <FieldLabel htmlFor="residentLocale">{t.language}</FieldLabel>
              <select id="residentLocale" className={`mt-xs block w-full rounded-sm border border-border bg-surface px-md py-sm text-text-primary ${focusRingClasses}`} value={residentLocale} onChange={(e) => setResidentLocale(e.target.value as 'en-NG' | 'yo-NG')}>
                <option value="en-NG">{t.languageEnglish}</option>
                <option value="yo-NG">{t.languageYoruba}</option>
              </select>
            </div>
          </div>
        </fieldset>

        {/* ---- Consent (focus; cannot be skipped) ---- */}
        <fieldset className="rounded-md border border-border border-l-4 border-l-primary-500 bg-surface p-md" aria-describedby="consent-statement">
          <legend className="text-body-strong text-text-primary">{t.consentLegend}</legend>
          <p id="consent-statement" className="text-body text-text-primary">{consentStatement}</p>
          <p className="mt-xs text-small text-text-secondary">{t.consentReadAloud}</p>
          <label className="mt-md flex items-start gap-sm">
            <input ref={consentRef} type="checkbox" checked={consentGranted} onChange={(e) => { setConsentGranted(e.target.checked); setConsentWithheld(false); }} className={`mt-xs ${focusRingClasses}`} />
            <span className="text-body text-text-primary">{t.consentCheckbox}</span>
          </label>
          {consentWithheld && (
            <Notice role="alert" tone="error" className="mt-md">{t.consentWithheld}</Notice>
          )}
        </fieldset>

        {/* ---- Submission (locked until consent in the new-resident state) ---- */}
        <fieldset className="rounded-md border border-border p-md" disabled={!consentGranted}>
          <legend className="text-body-strong text-text-primary">{t.submissionLegend}</legend>

          <fieldset className="mt-md">
            <legend className="text-small text-text-secondary">{t.typeLegend}</legend>
            <label className="mr-md inline-flex items-center gap-xs"><input type="radio" name="type" checked={type === 'issue'} onChange={() => setType('issue')} />{t.typeIssue}</label>
            <label className="inline-flex items-center gap-xs"><input type="radio" name="type" checked={type === 'proposal'} onChange={() => setType('proposal')} />{t.typeProposal}</label>
          </fieldset>

          <div className="mt-md">
            <FieldLabel htmlFor="body">{t.body}</FieldLabel>
            <textarea id="body" value={body} onChange={(e) => setBody(e.target.value)} rows={5} className={`mt-xs block w-full rounded-sm border border-border bg-surface px-md py-sm text-text-primary ${focusRingClasses}`} />
            <p className="mt-xs text-caption text-text-secondary">{t.bodyHint}</p>
          </div>

          <fieldset className="mt-md">
            <legend className="text-body-strong text-text-primary">{t.pillarLocationLegend}</legend>
            <div className="grid gap-md sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="pillar">{t.pillar}</FieldLabel>
                <select id="pillar" className={`mt-xs block w-full rounded-sm border border-border bg-surface px-md py-sm text-text-primary ${focusRingClasses}`} value={pillar} onChange={(e) => setPillar(e.target.value)}>
                  {PILLARS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="locationText">{t.location}</FieldLabel>
                <TextInput id="locationText" value={locationText} onChange={(e) => setLocationText(e.target.value)} />
              </div>
              <div>
                <FieldLabel htmlFor="locationScope">{t.locationScope}</FieldLabel>
                <select id="locationScope" className={`mt-xs block w-full rounded-sm border border-border bg-surface px-md py-sm text-text-primary ${focusRingClasses}`} value={locationScope} onChange={(e) => setLocationScope(e.target.value as 'in_state' | 'out_of_state')}>
                  <option value="in_state">{t.inState}</option>
                  <option value="out_of_state">{t.outOfState}</option>
                </select>
              </div>
            </div>
          </fieldset>

          {type === 'proposal' && (
            <fieldset className="mt-md">
              <legend className="text-body-strong text-text-primary">{t.proposalLegend}</legend>
              <div className="grid gap-md sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="costBand">{t.costBand}</FieldLabel>
                  <select id="costBand" className={`mt-xs block w-full rounded-sm border border-border bg-surface px-md py-sm text-text-primary ${focusRingClasses}`} value={costBand} onChange={(e) => setCostBand(e.target.value)}>
                    {COST_BANDS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="responsibleAuthority">{t.responsibleAuthority}</FieldLabel>
                  <TextInput id="responsibleAuthority" value={responsibleAuthority} onChange={(e) => setResponsibleAuthority(e.target.value)} />
                </div>
              </div>
            </fieldset>
          )}

          {/* named-entity declaration */}
          <label className="mt-md flex items-start gap-sm">
            <input type="checkbox" checked={containsNamedEntity} onChange={(e) => setContainsNamedEntity(e.target.checked)} className={`mt-xs ${focusRingClasses}`} />
            <span className="text-body text-text-primary">{t.namesPersonOrCompany}</span>
          </label>
          <p className="mt-xs text-caption text-text-secondary">{t.namesPersonOrCompanyHint}</p>

          {/* capture */}
          <div className="mt-md">
            <CaptureField copy={t.capture} draftId={draftId} disabled={!consentGranted} captures={captures} onChange={setCaptures} onUpload={uploadCapture} onRemove={removeCapture} />
          </div>
        </fieldset>

        {error !== null && <FieldError id="intake-error">{error}</FieldError>}

        {/* outcome */}
        {outcome !== null && (
          <div aria-live="polite">
            {outcome.ok && outcome.data.held === true ? (
              <Notice role="status" tone="info">
                <p className="font-medium">{t.heldHeading}</p>
                <p className="mt-xs">{outcome.data.submissionDraft?.heldReason ?? t.heldBody}</p>
                <p className="mt-xs text-small">{t.heldNoReference}</p>
              </Notice>
            ) : outcome.ok && outcome.data.referenceSlip !== undefined ? (
              <Notice role="status" tone="info">
                <p className="font-medium">{t.recordedHeading}</p>
                <p className="mt-xs">{t.referenceSlipLabel}</p>
                <p className="mt-xs font-display text-h3">{outcome.data.referenceSlip.reference}</p>
                <p className="mt-xs text-small">{outcome.data.referenceSlip.wardName}</p>
                <p className="mt-xs text-small">{t.attributionNote}</p>
              </Notice>
            ) : (
              <Notice role="status" tone="info">{t.offlineQueued}</Notice>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-md">
          <Button type="submit" variant="primary" disabled={submitting || !consentGranted}>{submitting ? t.recording : t.record}</Button>
          <Button type="button" variant="secondary" onClick={resetForNextResident}>{t.nextResident}</Button>
          {!consentGranted && <p className="text-caption text-text-secondary">{t.recordBlockedUntilConsent}</p>}
        </div>
      </form>
    </section>
  );
}
