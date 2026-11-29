/**
 * The Submission Form's shell (`apps/web/AGENTS.md` Structure: the `(record)` group;
 * `screens/06-submission-form.md`).
 *
 * The screen declares the record's masthead and the shared Footer. The group layout that will carry
 * both for every record route arrives with the public record task; until then this segment carries
 * them itself, as `/me` and `/contact` do, so `/submit` closes in the same voice as the rest of the
 * record.
 *
 * The header names the ward the record is placed in and the sign-in state; the footer carries the
 * campaign disclosure, the record links, the privacy notice, the contact route, My Record and the
 * language switch. The switch posts to this segment's own action so the resident returns to the form
 * in the language they chose (`C-033`, `C-039`).
 */
import type { ReactNode } from 'react';
import { RecordFooter, RecordHeader } from '@odp/ui';
import { getMessages, type LaunchLocale } from '../../../messages';
import { resolveLocale } from '../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../lib/session/session-cookies';
import { changeSubmitLocaleAction } from './actions';
import { readWardName, resolveSubmitSession } from './_lib/runtime';

export default async function SubmitLayout({ children }: { readonly children: ReactNode }) {
  const token = await presentedMemberSessionToken();
  const session = await resolveSubmitSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const copy = getMessages(locale);

  const wardName = session.kind === 'member' ? await readWardName(session.member.wardId) : null;
  const ward =
    session.kind === 'member'
      ? {
          href: '/join/ward',
          label:
            session.member.wardStatus === 'resolved' && wardName !== null
              ? wardName
              : copy.submit.wardUnresolved,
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
        signIn={
          session.kind === 'member'
            ? null
            : { href: '/sign-in?returnTo=%2Fsubmit', label: copy.myRecord.signedOutAction }
        }
      />
      <div className="flex-1 pt-button pb-button tablet:pb-0">{children}</div>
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
          action: changeSubmitLocaleAction,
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
