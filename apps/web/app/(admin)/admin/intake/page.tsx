/**
 * Screen 14: Assisted Intake (`screens/14-assisted-intake.md`, route `/admin/intake`, `C-058`,
 * `C-095`, `C-094`, `FEAT-004`, `FEAT-015`).
 *
 * Server component. The guarded admin shell has already proved a satisfied staff session + second
 * factor; this page re-checks the `ward_organiser` role itself. Renders the organiser's ward + name
 * (no member data), the resident form, consent (focus), capture, and every declared state. The
 * interaction lives in the smallest client island; reads here are server-side.
 */
import { redirect } from 'next/navigation';
import { createWardRepository } from '@odp/db';
import { RecordHeader } from '@odp/ui';
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { getStaffAdminDependencies } from '../../../../lib/staff-session/deps';
import { IntakeScreen } from './_shared/intake-screen';
import { assistedIntakeEnabled } from './_lib/flags';

export const dynamic = 'force-dynamic';

export default async function AssistedIntakePage() {
  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');
  if (access.kind === 'degraded') {
    const locale = await resolveLocale();
    const messages = getMessages(locale);
    return (
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="font-display text-display text-text-primary">{messages.intake.heading}</h1>
        <p role="alert" className="mt-md text-body text-text-secondary">{messages.intake.errorBody}</p>
      </div>
    );
  }
  // C-058/C-095: only a ward organiser may record assisted intake.
  if (access.staff.role !== 'ward_organiser') redirect('/admin');

  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const dependencies = await getStaffAdminDependencies();

  // `release.md` kill switch: with `assisted_intake` off the route stops. The organiser is otherwise
  // authorised, so the refusal is stated as the pause it is rather than a role error (`C-069`,
  // `FEAT-004`).
  if (!(await assistedIntakeEnabled(dependencies.database))) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="font-display text-display text-text-primary">
          {messages.intake.disabledHeading}
        </h1>
        <p role="alert" className="mt-md text-body text-text-secondary">
          {messages.intake.disabledBody}
        </p>
      </div>
    );
  }

  const wardNames = createWardRepository(dependencies.database.db);
  const authorisedWardIds = access.staff.authorisedWardIds;
  const wardId = authorisedWardIds[0] ?? null;
  let wardName: string | null = null;
  if (wardId !== null) {
    try { wardName = (await wardNames.getById(wardId))?.name ?? null; } catch { wardName = null; }
  }

  return (
    <div className="w-full">
      <RecordHeader
        productName={messages.brand.name}
        homeHref="/admin"
        menuLabel={messages.shell.skipToContent}
        destinations={[{ href: '/admin', label: messages.brand.name }, { href: '/admin/intake', label: messages.intake.heading }]}
        ward={{ label: wardName ?? messages.intake.wardUnknown }}
        signIn={null}
      />
      <div className="mt-lg">
        <IntakeScreen
          messages={messages}
          locale={locale}
          organiser={{ name: access.staff.fullName, wardId, wardName, authorisedWardIds }}
          initialOffline={false}
        />
      </div>
    </div>
  );
}
