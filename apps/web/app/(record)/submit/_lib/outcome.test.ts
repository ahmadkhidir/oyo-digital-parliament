/**
 * The Submission Form's outcome wording (`screens/06-submission-form.md`, `C-001`).
 *
 * A returned page must name a failure under its control, tell the resident the wait on a rate limit,
 * and render a success as a success. These tests exercise the mapping rather than the markup, so a
 * token that loses its sentence fails here.
 */
import { describe, expect, it } from 'vitest';
import { catalogues } from '../../../../messages';
import {
  describeOutcome,
  fieldMessage,
  fieldMessages,
  publishedStateOf,
} from './outcome';

const EN = catalogues['en-NG'];
const YO = catalogues['yo-NG'];

const base = {
  status: null,
  error: null,
  waitSeconds: null,
  reference: null,
  publishedState: null,
  locale: 'en-NG' as const,
};

describe('field failures (`C-014` fields)', () => {
  it('maps a field and reason onto the catalogue sentence', () => {
    expect(fieldMessage(EN.submit, 'body', 'TOO_SHORT')).toBe(
      EN.submit.errors.body.TOO_SHORT,
    );
    expect(fieldMessage(EN.submit, 'costBand', 'REQUIRED')).toBe(
      EN.submit.errors.costBand.REQUIRED,
    );
  });

  it('falls back to the generic sentence for a reason the field does not declare', () => {
    expect(fieldMessage(EN.submit, 'pillar', 'PATTERN_MISMATCH')).toBe(EN.submit.errors.generic);
    expect(fieldMessage(EN.submit, 'unknownField', 'REQUIRED')).toBe(EN.submit.errors.generic);
  });

  it('words every field it is handed', () => {
    const messages = fieldMessages(EN.submit, { body: 'REQUIRED', pillar: 'REQUIRED' });
    expect(messages).toEqual({
      body: EN.submit.errors.body.REQUIRED,
      pillar: EN.submit.errors.pillar.REQUIRED,
    });
  });

  it('uses the Yoruba sentence when the page is in that locale', () => {
    expect(fieldMessage(YO.submit, 'body', 'TOO_LONG')).toBe(YO.submit.errors.body.TOO_LONG);
  });
});

describe('published states (`C-014`)', () => {
  it('maps the returned status to the panel state', () => {
    expect(publishedStateOf('withheld')).toBe('withheld');
    expect(publishedStateOf('out_of_area')).toBe('out_of_area');
    expect(publishedStateOf('decided')).toBe('awaiting');
    expect(publishedStateOf('something else')).toBe('awaiting');
    expect(publishedStateOf(null)).toBe('awaiting');
  });
});

describe('describeOutcome', () => {
  it('renders a publication as a success panel with its reference and state', () => {
    const outcome = describeOutcome(EN, {
      ...base,
      status: 'published',
      reference: 'ODP-004821',
      publishedState: 'withheld',
    });
    expect(outcome.notice).toBeNull();
    expect(outcome.panel).toEqual({
      kind: 'published',
      reference: 'ODP-004821',
      state: 'withheld',
    });
  });

  it('does not turn a malformed reference into a link', () => {
    const outcome = describeOutcome(EN, {
      ...base,
      status: 'published',
      reference: 'not-a-reference',
    });
    expect(outcome.panel).toEqual({
      kind: 'published',
      reference: null,
      state: 'awaiting',
    });
  });

  it('renders a backing as its own confirmation', () => {
    const outcome = describeOutcome(EN, {
      ...base,
      status: 'backed',
      reference: 'ODP-004821',
    });
    expect(outcome.panel).toEqual({ kind: 'backed', reference: 'ODP-004821' });
  });

  it('keeps a lost draft recoverable with the start-fresh action', () => {
    const outcome = describeOutcome(EN, { ...base, error: 'draft_expired' });
    expect(outcome.notice).toMatchObject({
      tone: 'warning',
      message: EN.submit.draftExpired,
      action: { href: '/submit?fresh=1', label: EN.submit.startFresh },
    });
  });

  it('states the wait a rate limit carried', () => {
    const outcome = describeOutcome(EN, {
      ...base,
      error: 'rate_limited',
      waitSeconds: 120,
    });
    expect(outcome.notice?.message).toBe(
      EN.submit.rateLimited.body.replace('{wait}', 'about 2 minutes'),
    );
  });

  it('asks for the out-of-area confirmation without a notice of its own', () => {
    const outcome = describeOutcome(EN, { ...base, error: 'out_of_area' });
    expect(outcome.notice).toBeNull();
    expect(outcome.outOfAreaConfirmation).toBe(true);
  });

  it('words each backing refusal', () => {
    expect(describeOutcome(EN, { ...base, error: 'back_duplicate' }).notice?.message).toBe(
      EN.submit.similar.backDuplicate,
    );
    expect(describeOutcome(EN, { ...base, error: 'back_ward' }).notice?.message).toBe(
      EN.submit.similar.backWard,
    );
    expect(describeOutcome(EN, { ...base, error: 'back_withdrawn' }).notice?.message).toBe(
      EN.submit.similar.backWithdrawn,
    );
  });

  it('states a lost suggestion without implying anything was published', () => {
    expect(describeOutcome(EN, { ...base, error: 'similar_expired' }).notice?.message).toBe(
      EN.submit.similar.unavailable,
    );
  });
});
