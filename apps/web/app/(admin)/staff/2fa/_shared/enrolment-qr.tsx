/**
 * The enrolment QR (`screens/25-staff-totp.md` Enrolment QR code; `C-092`).
 *
 * A Server Component, because the symbol is drawn once where the `otpauth` URI already is: the
 * matrix is encoded on the server and shipped as SVG, so no encoder and no script reach the browser
 * and the enrolment state still shows a code with scripting disabled.
 *
 * Two details are functional rather than decorative. The four-module quiet zone is part of the
 * viewBox, because a scanner needs the white margin to find the symbol's edges; and the modules and
 * the background are absolute black and white rather than the theme's text and surface tokens,
 * because a camera reads contrast, not a design system. The image carries the caller's accessible
 * name so a screen reader announces the code's purpose instead of an unnamed graphic (`NFR-044`).
 */
import { create as createQrCode } from 'qrcode';

/** The quiet zone a scanner needs on every side of the symbol, in modules. */
const QUIET_ZONE_MODULES = 4;

export interface EnrolmentQrProps {
  /** The `otpauth://` URI the begin step returned. It is encoded, never printed. */
  readonly uri: string;
  /** The image's accessible name, from the message catalogue in the reader's locale. */
  readonly label: string;
}

/**
 * Builds the run-length path for one QR matrix.
 *
 * Each row's consecutive dark modules become one horizontal bar, so a symbol costs a few hundred
 * path commands instead of one per module and the markup stays proportionate to what it draws.
 */
function modulesToPath(data: Uint8Array, size: number): string {
  const commands: string[] = [];
  for (let row = 0; row < size; row += 1) {
    let runStart = -1;
    for (let column = 0; column <= size; column += 1) {
      const dark = column < size && data[row * size + column] === 1;
      if (dark && runStart === -1) runStart = column;
      if (!dark && runStart !== -1) {
        const x = runStart + QUIET_ZONE_MODULES;
        const y = row + QUIET_ZONE_MODULES;
        const width = column - runStart;
        commands.push(`M${x} ${y}h${width}v1h-${width}z`);
        runStart = -1;
      }
    }
  }
  return commands.join('');
}

export function EnrolmentQr({ uri, label }: EnrolmentQrProps) {
  const { modules } = createQrCode(uri, { errorCorrectionLevel: 'M' });
  const side = modules.size + QUIET_ZONE_MODULES * 2;

  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="h-auto w-full max-w-xs rounded-sm"
    >
      <rect width={side} height={side} fill="#ffffff" />
      <path d={modulesToPath(modules.data, modules.size)} fill="#000000" />
    </svg>
  );
}
