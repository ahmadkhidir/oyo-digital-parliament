/**
 * The deployable's network-boundary gate (`NFR-026`).
 *
 * Next.js 16 replaced the `middleware` file convention with `proxy.ts` and warns at build time when
 * the old name is present. The gate therefore lives here, and the exported function is `proxy`.
 * What it does is unchanged: it is the fast redirect for a visitor with no member session reaching
 * a member-only path, and it is not the authorisation.
 *
 * Every page and action behind these routes resolves the session itself (`readSession`, `C-007`)
 * and never trusts this gate, because a matcher change or a refactor can silently drop its
 * coverage.
 *
 * It also stamps the requested path on the internal request as `x-odp-pathname`. The record shell
 * uses it to send a signed-out reader to sign-in with the page they were on, so a shared
 * submission link returns to that submission (`screens/01` Edge Cases). The value is the path the
 * router already received, never a query string: no personal data rides in it.
 *
 * The cookie it checks is the member session's own name (`C-007`, `C-008`; the domain keeps the
 * constant off its root, so the transport spells it here and the test beside `lib/session` asserts
 * the spelling).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { MEMBER_GATE_COOKIE, memberGateDecision } from './lib/session/gate';

/** Runs the gate for one request. */
export function proxy(request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-odp-pathname', request.nextUrl.pathname);

  const decision = memberGateDecision(
    request.nextUrl.pathname,
    request.cookies.get(MEMBER_GATE_COOKIE) !== undefined,
  );
  if (decision.action === 'next')
    return NextResponse.next({ request: { headers: requestHeaders } });

  const url = request.nextUrl.clone();
  url.pathname = decision.to;
  url.search = '';
  url.searchParams.set('returnTo', decision.returnTo);
  return NextResponse.redirect(url);
}

/** Every page and route, except the static files the framework serves itself. */
export const config = {
  matcher: ['/((?!_next/static|_next/image|brand|fonts|favicon.ico).*)'],
};
