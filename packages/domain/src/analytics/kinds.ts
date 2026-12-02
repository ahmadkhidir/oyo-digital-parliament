/**
 * The value kinds an analytics property may be declared as (`C-089`, `analytics.md` Event Taxonomy).
 *
 * The taxonomy is a closed vocabulary of *names* and *shapes*. There is deliberately no `text` kind:
 * no analytics property can hold prose, an address, a ward description or a submission excerpt,
 * because no kind accepts whitespace-bearing text. A property whose value needs to be described in
 * words is the wrong property for this envelope.
 *
 * Wire values are JSON scalars only (`string | number | boolean`), or `null` where a property is
 * declared nullable because the event has nothing to measure (`EVT-049`'s `duration_seconds` on an
 * image). A nested object or array is rejected at validation, so a caller cannot smuggle a free-text
 * blob through a structured property.
 */

/** A property's declared value domain. */
export type AnalyticsPropertyKind =
  | { readonly type: 'boolean' }
  | { readonly type: 'integer'; readonly min: number; readonly max?: number }
  | { readonly type: 'enum'; readonly values: readonly string[] }
  | { readonly type: 'token'; readonly maxLength: number }
  | { readonly type: 'identifier'; readonly prefix: string }
  | { readonly type: 'quarter' }
  /**
   * A declared absence: `null` is a value the event sends, and anything else must satisfy `of`.
   *
   * A property that can mean "nothing to measure" is declared nullable rather than omitted, so the
   * receiving side validates the same key set on every event of that name (`C-089`).
   */
  | { readonly type: 'nullable'; readonly of: AnalyticsPropertyKind };

/**
 * The kinds permitted for a declared payload value. Used as a mapped constraint so declaring
 * `signed_in: string` with a boolean kind, or `days_overdue: string` with an integer kind, fails to
 * compile rather than failing at run time on a live event.
 *
 * Comparisons are wrapped in tuples so a union value such as `'en-NG' | 'yo-NG'` resolves to the
 * string kinds instead of distributing across the conditional.
 */
export type KindFor<V> = [V] extends [boolean]
  ? { readonly type: 'boolean' }
  : [V] extends [number]
    ? { readonly type: 'integer'; readonly min: number; readonly max?: number }
    : [V] extends [string]
      ? Extract<AnalyticsPropertyKind, { type: 'enum' | 'token' | 'identifier' | 'quarter' }>
      : [V] extends [number | null]
        ? {
            readonly type: 'nullable';
            readonly of: { readonly type: 'integer'; readonly min: number; readonly max?: number };
          }
        : never;

/** A boolean flag. */
export function booleanKind(): { readonly type: 'boolean' } {
  return { type: 'boolean' };
}

/** A whole number in a stated band. `max` is omitted where the specification sets no ceiling. */
export function integerKind(
  min: number,
  max?: number,
): { readonly type: 'integer'; readonly min: number; readonly max?: number } {
  return max === undefined ? { type: 'integer', min } : { type: 'integer', min, max };
}

/** One of a closed set of values, spelled exactly as `schema.md` or `.contracts/` spells them. */
export function enumKind(values: readonly string[]): {
  readonly type: 'enum';
  readonly values: readonly string[];
} {
  return { type: 'enum', values };
}

/**
 * A stable lower-case code: `reason_code`, `rule_code`, `failure_code`, a device class, a screen id.
 * The pattern forbids spaces, so a token can never carry a sentence.
 */
export function tokenKind(maxLength = 60): { readonly type: 'token'; readonly maxLength: number } {
  return { type: 'token', maxLength };
}

/** A record identifier in the `C-001` form: a three-letter prefix, an underscore, a Crockford id. */
export function identifierKind(prefix: string): {
  readonly type: 'identifier';
  readonly prefix: string;
} {
  return { type: 'identifier', prefix };
}

/** A quarter in the `schema.md` form, `YYYY-QN`. */
export function quarterKind(): { readonly type: 'quarter' } {
  return { type: 'quarter' };
}

/**
 * A property that may be `null`, otherwise a value of the kind given.
 *
 * `EVT-049` uses this for `duration_seconds`: an image has no duration, and the event still sends the
 * key with `null` rather than omitting it, so every `media_upload_accepted` validates the same shape.
 */
export function nullableKind<K extends AnalyticsPropertyKind>(of: K): {
  readonly type: 'nullable';
  readonly of: K;
} {
  return { type: 'nullable', of };
}
