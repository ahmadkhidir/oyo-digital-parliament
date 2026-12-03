/**
 * `POST /api/submission-drafts/{draftId}/attachments` (`C-094`, `FEAT-015`).
 *
 * The route's own responsibilities are the transport, the session and the envelope: a signed-out
 * caller is refused before any work, an accepted upload answers `201` with the `att_` identifier and
 * the queued state, and a refusal keeps its `C-001` code. The media module's own tests cover the
 * admission, staging and replay rules; this suite proves the answer never carries a storage key, a
 * filename or a checksum.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  resolveDraftWriter: vi.fn(),
  receiveAttachment: vi.fn(),
  getSubmissionRuntime: vi.fn(),
  evidenceAttachmentsEnabled: vi.fn(),
}));

vi.mock('../../../../../lib/media/access', () => ({
  resolveDraftWriter: mocks.resolveDraftWriter,
}));

vi.mock('../../../../../lib/media/uploads', () => ({
  receiveAttachment: mocks.receiveAttachment,
}));

vi.mock('../../../../(record)/submit/_lib/runtime', () => ({
  getSubmissionRuntime: mocks.getSubmissionRuntime,
  evidenceAttachmentsEnabled: mocks.evidenceAttachmentsEnabled,
}));

import { POST } from './route';

const DRAFT = 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** One multipart request carrying a small JPEG part. */
function request(): NextRequest {
  const form = new FormData();
  form.append(
    'file',
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'market.jpg', {
      type: 'image/jpeg',
    }),
  );
  return new NextRequest(`http://localhost/api/submission-drafts/${DRAFT}/attachments`, {
    method: 'POST',
    headers: { 'idempotency-key': KEY },
    body: form,
  });
}

/** Calls the exported handler the way Next does. */
function call(): Promise<Response> {
  return POST(request(), { params: Promise.resolve({ draftId: DRAFT }) });
}

describe('POST /api/submission-drafts/{draftId}/attachments (C-094)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveDraftWriter.mockResolvedValue({
      kind: 'caller',
      caller: { kind: 'member', memberId: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA' },
    });
    mocks.getSubmissionRuntime.mockResolvedValue({
      platform: { clock: { now: () => new Date('2026-11-18T09:35:00Z') } },
      database: { db: { marker: 'db' } },
    });
    mocks.evidenceAttachmentsEnabled.mockResolvedValue(true);
    mocks.receiveAttachment.mockResolvedValue({
      ok: true,
      idempotentReplay: false,
      attachment: {
        id: 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA',
        kind: 'image',
        contentType: 'image/jpeg',
        position: 1,
        processingState: 'queued',
        scanState: 'pending',
        createdAt: '2026-11-18T09:35:00Z',
      },
    });
  });

  it('refuses a signed-out caller before reading a store', async () => {
    mocks.resolveDraftWriter.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.getSubmissionRuntime).not.toHaveBeenCalled();
  });

  it('refuses a new upload when the evidence-attachments flag is off', async () => {
    mocks.evidenceAttachmentsEnabled.mockResolvedValue(false);

    const response = await call();

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_UPLOAD_DISABLED' },
    });
    // The kill switch refuses before the media module can stage a byte (`release.md`, C-094).
    expect(mocks.receiveAttachment).not.toHaveBeenCalled();
  });

  it('answers 201 with the att_ identifier and the queued state, and nothing storage-shaped', async () => {
    const response = await call();
    const text = await response.text();

    expect(response.status).toBe(201);
    expect(JSON.parse(text)).toMatchObject({
      data: {
        attachment: {
          id: 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA',
          kind: 'image',
          position: 1,
          processingState: 'queued',
          scanState: 'pending',
        },
      },
      meta: { idempotentReplay: false },
    });
    expect(text).not.toContain('storage');
    expect(text).not.toContain('checksum');
    expect(text).not.toContain('market.jpg');
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });

  it('marks a replayed transfer without storing it twice', async () => {
    mocks.receiveAttachment.mockResolvedValue({
      ok: true,
      idempotentReplay: true,
      attachment: {
        id: 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA',
        kind: 'image',
        contentType: 'image/jpeg',
        position: 1,
        processingState: 'queued',
        scanState: 'pending',
        createdAt: '2026-11-18T09:35:00Z',
      },
    });

    const response = await call();

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ meta: { idempotentReplay: true } });
  });

  it('prints a policy refusal with the contract’s status and cause', async () => {
    mocks.receiveAttachment.mockResolvedValue({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'ATTACHMENT_LIMIT_EXCEEDED',
      message: 'A submission may carry at most five images.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_LIMIT_EXCEEDED' },
    });
  });
});
