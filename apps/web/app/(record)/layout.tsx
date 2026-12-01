/**
 * The record group's shell (`apps/web/AGENTS.md` Structure: Route group; `screens.md` Component
 * Library: Record Header and Footer).
 *
 * Every public record screen and the member's own surface runs inside this one frame: one
 * masthead, one content column, one footer. A segment no longer composes its own header or
 * footer, so the record cannot end up with two different mastheads or two language switches.
 *
 * The layout resolves the member session only to place the ward and the sign-in door. It never
 * authorises: a page that needs a member still resolves the session itself (`/me`, `/submit`),
 * and a session store failure renders as a signed-out visit on pages whose content is public.
 *
 * The locale follows the account when one is signed in, so the footer switch and the entry
 * screens cannot disagree about the language in force (`C-039`).
 */
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { RecordFooter, RecordHeader } from '@odp/ui';
import { getMessages, type LaunchLocale } from '../../messages';
import { resolveLocale } from '../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../lib/session/session-cookies';
import { readWardName, resolveMyRecordSession } from './me/_lib/runtime';
import { changeLocaleAction } from './_shell/actions';

export default async function RecordGroupLayout({ children }: { readonly children: ReactNode }) {
  const token = await presentedMemberSessionToken();
  const session = await resolveMyRecordSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const copy = getMessages(locale);

  // The proxy stamps the requested path; a shared submission link then returns to itself after
  // sign-in (`screens/01` Edge Cases). Only the path travels, never a query string.
  const pathname = (await headers()).get('x-odp-pathname')?.trim() || '/';
  const signIn = {
    href: `/sign-in?returnTo=${encodeURIComponent(pathname)}`,
    label: copy.myRecord.signedOutAction,
  };

  const wardName = session.kind === 'member' ? await readWardName(session.member.wardId) : null;
  const ward =
    session.kind === 'member'
      ? {
          label:
            session.member.wardStatus === 'resolved' && wardName !== null
              ? wardName
              : copy.myRecord.wardUnresolved,
          // The ward report route has not shipped; only the unresolved ward has a real destination.
          ...(session.member.wardStatus === 'resolved' ? {} : { href: '/join/ward' }),
        }
      : null;

  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <RecordHeader
        productName={copy.brand.name}
        homeHref="/"
        markSrc="/brand/mark.svg"
        markAlt=""
        menuLabel={copy.footer.navLabel}
        destinations={[
          { href: '/', label: copy.footer.links.commitments },
          { href: '/declined', label: copy.footer.links.ledger },
          { href: '/report-card', label: copy.footer.links.reportCard },
          { href: '/me', label: copy.footer.links.myRecord },
        ]}
        ward={ward}
        signIn={session.kind === 'member' ? null : signIn}
      />

      <div className="flex-1">{children}</div>

      <RecordFooter
        disclosure={copy.footer.disclosure}
        navLabel={copy.footer.navLabel}
        recordLinks={[
          { href: '/commitments', label: copy.footer.links.commitments },
          { href: '/declined', label: copy.footer.links.ledger },
          { href: '/report-card', label: copy.footer.links.reportCard },
          { href: '/me', label: copy.footer.links.myRecord },
        ]}
        privacy={{ href: '/privacy', label: copy.footer.links.privacy }}
        contact={{ href: '/contact', label: copy.footer.links.contact }}
        dataRights={{ href: '/me', label: copy.footer.links.myRecord }}
        languageSwitch={{
          id: 'footer-locale',
          name: 'locale',
          legend: copy.footer.languageLegend,
          action: changeLocaleAction,
          currentValue: locale,
          options: [
            { value: 'en-NG', label: copy.footer.languages['en-NG'] },
            { value: 'yo-NG', label: copy.footer.languages['yo-NG'] },
          ],
          submitLabel: copy.footer.languageApply,
        }}
      />
    </div>
  );
}
