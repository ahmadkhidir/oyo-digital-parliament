/**
 * `EVT-010`, `EVT-012` and `EVT-013` schema validity (`C-089`).
 *
 * The use cases emit the taxonomy's names and properties; this suite proves each one is accepted by
 * the analytics envelope the rest of the platform sends, so a property the taxonomy does not declare
 * fails here rather than in production.
 */
import { describe, expect, it } from 'vitest';
import { buildAnalyticsEvent } from '../analytics/envelope.ts';
import { createSubmissionHarness } from './fakes.ts';
import { publishSubmission } from './use-cases/publish-submission.ts';
import { saveSubmissionDraft } from './use-cases/save-submission-draft.ts';
import type { SubmissionAnalyticsEvent, SubmissionCaller } from './index.ts';

const caller: SubmissionCaller = {
  kind: 'member',
  memberId: 'mbr_MEMBER1',
  correlationId: 'req_TEST1',
};
const member = { id: 'mbr_MEMBER1', wardId: 'wrd_AGBOWO', wardStatus: 'resolved' as const };
const body =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

/** Wraps one emitted event in the `C-089` envelope the dispatcher would send. */
function envelopeFor(event: SubmissionAnalyticsEvent) {
  const common = {
    eventId: 'evt_0001',
    occurredAt: '2026-11-18T09:00:00Z',
    sessionId: 'ses_0001',
    userId: 'usr_0001',
    anonymousId: null,
    appVersion: '2026.1.0',
    locale: 'en-NG' as const,
    ...('correlationId' in event ? { correlationId: event.correlationId } : {}),
  };

  switch (event.name) {
    case 'submission_drafted':
      return buildAnalyticsEvent({ name: event.name, properties: event.properties, ...common });
    case 'submission_published':
      return buildAnalyticsEvent({ name: event.name, properties: event.properties, ...common });
    case 'submission_publish_failed':
      return buildAnalyticsEvent({ name: event.name, properties: event.properties, ...common });
  }
}

describe('submission analytics events', () => {
  it('emits EVT-010 in the envelope when a draft is first held', async () => {
    const fakes = createSubmissionHarness({ members: [member] });
    await saveSubmissionDraft(caller, fakes.ports, {
      type: 'proposal',
      pillar: 'infrastructure',
      body,
    });
    expect(fakes.analytics).toHaveLength(1);
    const event = fakes.analytics[0];
    if (event === undefined) return;
    expect(event.name).toBe('submission_drafted');
    expect(envelopeFor(event).ok).toBe(true);
  });

  it('emits EVT-012 in the envelope when a submission publishes', async () => {
    const fakes = createSubmissionHarness({ members: [member] });
    await publishSubmission(caller, fakes.ports, {
      type: 'proposal',
      body,
      pillar: 'infrastructure',
      locationText: 'Agbowo market',
      locationScope: 'in_state',
      costBand: '5m_to_20m',
      responsibleAuthority: 'Ibadan North Local Government',
    });
    expect(fakes.analytics).toHaveLength(1);
    const event = fakes.analytics[0];
    if (event === undefined) return;
    expect(event.name).toBe('submission_published');
    expect(envelopeFor(event).ok).toBe(true);
  });

  it('emits EVT-013 in the envelope, with its correlation identifier, when publication fails', async () => {
    const fakes = createSubmissionHarness({ members: [member] });
    await publishSubmission(caller, fakes.ports, {
      type: 'proposal',
      body,
      pillar: 'infrastructure',
      locationText: 'Agbowo market',
      locationScope: 'in_state',
      costBand: null,
    });
    expect(fakes.analytics).toHaveLength(1);
    const event = fakes.analytics[0];
    if (event === undefined) return;
    expect(event.name).toBe('submission_publish_failed');
    expect(envelopeFor(event).ok).toBe(true);
  });
});
