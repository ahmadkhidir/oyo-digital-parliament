/**
 * The one configuration schema (`NFR-024`, `NFR-045`, `C-076`, `C-078`).
 *
 * Every variable the application or the worker reads is declared here once — its group, its type,
 * whether a value is required, whether it is a secret, its permitted range or enum, and the local
 * placeholder that `infra/local/environment.mjs` renders into `.env.example`. Adding a variable
 * starts here; the loader, the local environment contract and the example file all read this list,
 * so they cannot drift apart.
 *
 * Two rules shape the declarations:
 *
 * - A secret has no default and no fallback literal. A missing secret is a failed boot, never a
 *   silently degraded provider (`packages/platform/AGENTS.md` Discipline).
 * - A provider that is not configured is named as such (`none`), not imitated. The SMS and model
 *   adapters then hold or skip work instead of fabricating a delivery or an inference result.
 *
 * Nothing in this module reads the environment. `process.env` appears only in `load.ts`, and the
 * values here are inert declarations so the local tooling can import them from plain Node.
 *
 * @module config/schema
 */

/** The headings the rendered example file uses, in order. */
export type ConfigGroup =
  | 'postgres'
  | 'redis'
  | 'session'
  | 'credentials'
  | 'limits'
  | 'cache'
  | 'storage'
  | 'media'
  | 'sms'
  | 'model'
  | 'contact'
  | 'flags'
  | 'worker';

/** The shape a value must have. */
export type VariableKind = 'text' | 'url' | 'integer' | 'boolean' | 'enum' | 'bucket' | 'base64key';

/** One declared variable. */
export interface VariableSpec {
  /** The exact environment variable name. */
  readonly name: string;
  readonly group: ConfigGroup;
  /** A one-line statement of what the variable configures, rendered above it in `.env.example`. */
  readonly description: string;
  /** True when a log, an error or an inspection must never echo the value. */
  readonly secret: boolean;
  readonly kind: VariableKind;
  /** True when a missing value fails the boot. A variable with a default is never `required`. */
  readonly required: boolean;
  /** The value used when the variable is absent. Only ever set on a non-secret variable. */
  readonly default?: string;
  /** Permitted schemes for a `url` variable. */
  readonly protocols?: readonly string[];
  /** For a `url` variable: whether the path must name something (a database). */
  readonly requiresPath?: boolean;
  /** Inclusive range for an `integer` variable. */
  readonly min?: number;
  readonly max?: number;
  /** Permitted spellings for an `enum` variable. */
  readonly values?: readonly string[];
  /**
   * A requirement that depends on another variable — a provider's credentials are required only when
   * that provider is selected. Evaluated against the raw, already-parsed string values.
   */
  readonly requiredWhen?: (values: Readonly<Record<string, string>>) => boolean;
}

/** A provider selected but not configured still boots; it reports held work instead of faking it. */
const smsEnabled = (values: Readonly<Record<string, string>>): boolean =>
  values.SMS_PROVIDER === 'http';

const modelEnabled = (values: Readonly<Record<string, string>>): boolean =>
  values.MODEL_PROVIDER === 'http';

const scannerEnabled = (values: Readonly<Record<string, string>>): boolean =>
  values.MEDIA_SCANNER_PROVIDER === 'http';

/**
 * The limiter buckets the use cases name (`NFR-027`, `C-001`).
 *
 * The bucket is the unit an operator caps: one bucket may be consulted against a number, an address,
 * a member, a ward or a staff user, and each subject is counted separately. A bucket with no cap is
 * refused by the adapter rather than left unlimited, so this list is the whole surface.
 *
 * The identity buckets are counted over `RATE_LIMIT_WINDOW_MINUTES`. The publication, backing,
 * comment and report buckets at the end are the caps `C-014`, `C-017`, `C-019` and `C-022` raise
 * `RATE_LIMITED` for; the screens that own them count the cap over the civil day their "today"
 * wording promises, so that window is theirs and not this one.
 *
 * Each discourse bucket is named exactly as the use case consults it, so a cap is read by the name
 * the contract uses rather than borrowed from a neighbouring allowance. `C-019` raises a per-account
 * cap and a per-ward cap on comments; `C-022` raises a per-account cap on a content report and names
 * no ward cap, because a report is about one item rather than a ward.
 */
export const RATE_LIMIT_BUCKETS = [
  'sign_in',
  'sign_in_address',
  'registration',
  'registration_address',
  'registration_resend',
  'staff_sign_in',
  'data_request',
  'display_name_change',
  'submission_publish',
  'submission_publish_ward',
  'backing_create',
  'backing_create_ward',
  'comment_publish',
  'comment_publish_ward',
  'content_report',
] as const;

/** One limiter bucket. */
export type RateLimitBucket = (typeof RATE_LIMIT_BUCKETS)[number];

/** The environment variable that sets one bucket's cap. */
export const RATE_LIMIT_BUCKET_VARIABLES: Readonly<Record<RateLimitBucket, string>> = {
  sign_in: 'RATE_LIMIT_SIGN_IN_PER_NUMBER',
  sign_in_address: 'RATE_LIMIT_SIGN_IN_PER_ADDRESS',
  registration: 'RATE_LIMIT_REGISTRATION_PER_NUMBER',
  registration_address: 'RATE_LIMIT_REGISTRATION_PER_ADDRESS',
  registration_resend: 'RATE_LIMIT_REGISTRATION_RESEND_PER_NUMBER',
  staff_sign_in: 'RATE_LIMIT_STAFF_SIGN_IN_PER_SUBJECT',
  data_request: 'RATE_LIMIT_DATA_REQUEST_PER_MEMBER',
  display_name_change: 'RATE_LIMIT_DISPLAY_NAME_CHANGE_PER_MEMBER',
  submission_publish: 'RATE_LIMIT_SUBMISSION_PUBLISH_PER_MEMBER',
  submission_publish_ward: 'RATE_LIMIT_SUBMISSION_PUBLISH_PER_WARD',
  backing_create: 'RATE_LIMIT_BACKING_CREATE_PER_MEMBER',
  backing_create_ward: 'RATE_LIMIT_BACKING_CREATE_PER_WARD',
  comment_publish: 'RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER',
  comment_publish_ward: 'RATE_LIMIT_COMMENT_PUBLISH_PER_WARD',
  content_report: 'RATE_LIMIT_CONTENT_REPORT_PER_MEMBER',
};

/**
 * The model-backed capabilities, spelled as `C-078` and `analytics.md` spell them.
 *
 * Each one carries its own pinned version, timeout and cost ceiling (`NFR-050` to `NFR-053`), so the
 * gateway never borrows another capability's contract.
 */
export const MODEL_CAPABILITIES = [
  'similar_submission',
  'ward_candidate',
  'moderation_routing',
  'budget_line_extraction',
] as const;

/** One model-backed capability name. */
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

/**
 * The feature flags `release.md` declares, with an environment default.
 *
 * The default is the flag's launch state: every one of the seven starts off. The operator console
 * (`C-069`) changes the live state; this variable seeds an environment so a fresh deployment does not
 * inherit a previous one's switches.
 */
export const FEATURE_FLAGS = [
  'ward_candidate_suggestions',
  'similar_submission_suggestions',
  'moderation_routing',
  'assisted_intake',
  'budget_line_extraction',
  'report_card_workbench',
  'session_reservations',
] as const;

/** One declared feature flag. */
export type FeatureFlagName = (typeof FEATURE_FLAGS)[number];

/** The environment variable that seeds one feature flag. */
export function featureFlagVariable(flag: FeatureFlagName): string {
  return `FEATURE_${flag.toUpperCase()}`;
}

/**
 * The model variable suffixes, per capability, so the four triples are declared in a loop rather
 * than copied out sixteen times.
 */
const MODEL_VARIABLE_SUFFIX = {
  similar_submission: 'SIMILAR_SUBMISSION',
  ward_candidate: 'WARD_CANDIDATE',
  moderation_routing: 'MODERATION_ROUTING',
  budget_line_extraction: 'BUDGET_LINE_EXTRACTION',
} as const satisfies Record<ModelCapability, string>;

/** The variable-name suffix for one capability, used by the schema and by the loader. */
export function modelVariableSuffix(capability: ModelCapability): string {
  return MODEL_VARIABLE_SUFFIX[capability];
}

/** The per-1,000-unit ceiling in USD micros, from `NFR-050` to `NFR-053`. */
const MODEL_COST_CEILING_DEFAULT_MICROS: Record<ModelCapability, string> = {
  // NFR-050 and NFR-051: $0.05 per 1,000 units.
  similar_submission: '50000',
  ward_candidate: '50000',
  // NFR-052: $0.10 per 1,000 classifications.
  moderation_routing: '100000',
  // NFR-053: $0.50 per 1,000 extractions.
  budget_line_extraction: '500000',
};

/** The timeout `C-078` prints for a capability call. */
const MODEL_TIMEOUT_DEFAULT_MS = '1500';

/** Declarations for the three model variables that exist once per capability. */
function modelCapabilityVariables(): VariableSpec[] {
  return MODEL_CAPABILITIES.flatMap((capability) => {
    const suffix = MODEL_VARIABLE_SUFFIX[capability];
    return [
      {
        name: `MODEL_VERSION_${suffix}`,
        group: 'model',
        description: `Pinned model version for the ${capability} capability (C-078, NFR-050 to NFR-053).`,
        secret: false,
        kind: 'text',
        required: false,
        requiredWhen: modelEnabled,
      },
      {
        name: `MODEL_TIMEOUT_MS_${suffix}`,
        group: 'model',
        description: `Per-call timeout for ${capability}, in milliseconds; C-078 rewrites the caller's value from it.`,
        secret: false,
        kind: 'integer',
        required: false,
        default: MODEL_TIMEOUT_DEFAULT_MS,
        min: 100,
        max: 30000,
      },
      {
        name: `MODEL_COST_CEILING_MICROS_PER_THOUSAND_${suffix}`,
        group: 'model',
        description: `Spend ceiling for ${capability} in USD micros per 1,000 units (NFR-050 to NFR-053).`,
        secret: false,
        kind: 'integer',
        required: false,
        default: MODEL_COST_CEILING_DEFAULT_MICROS[capability],
        min: 1,
        max: 1_000_000_000,
      },
    ];
  });
}

/** The declarations for the seven feature flags, all off by default (`release.md`). */
function featureFlagVariables(): VariableSpec[] {
  return FEATURE_FLAGS.map((flag) => ({
    name: featureFlagVariable(flag),
    group: 'flags' as const,
    description: `Launch state for the ${flag} flag; the operator console changes the live value (C-069).`,
    secret: false,
    kind: 'boolean' as const,
    required: false,
    default: 'false',
  }));
}

/**
 * Every variable, in the order `.env.example` renders them.
 *
 * The order is the dotted line an operator reads: the database, the cache, the bucket, the SMS
 * gateway, the model gateway, then the flags.
 */
export const VARIABLES: readonly VariableSpec[] = [
  {
    name: 'DATABASE_URL',
    group: 'postgres',
    description:
      'Connection string for the Primary Database; used by the app, the worker and drizzle-kit.',
    secret: true,
    kind: 'url',
    required: true,
    protocols: ['postgres:', 'postgresql:'],
    requiresPath: true,
  },
  {
    name: 'REDIS_URL',
    group: 'redis',
    description:
      'Read cache, session store and rate-limit counters. Treated as a secret because a managed URL carries a password.',
    secret: true,
    kind: 'url',
    required: true,
    protocols: ['redis:', 'rediss:'],
    requiresPath: false,
  },
  {
    name: 'SESSION_CODE_TTL_MINUTES',
    group: 'session',
    description:
      'How long a one-time code works, in minutes. The code message states the same number, so the two cannot disagree.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '10',
    min: 5,
    max: 60,
  },
  {
    name: 'SESSION_MEMBER_IDLE_MINUTES',
    group: 'session',
    description:
      'Member session idle timeout, in minutes. A session is opened at no more than this value and renewed on every request, up to the twelve-hour window C-003 prints (NFR-026).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '720',
    min: 5,
    max: 1440,
  },
  {
    name: 'SESSION_STAFF_IDLE_MINUTES',
    group: 'session',
    description:
      'Staff session idle timeout, in minutes. C-092 fixes thirty; the absolute window stays eight hours from the password step.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '30',
    min: 5,
    max: 240,
  },
  {
    name: 'STAFF_TOTP_SECRET_KEY',
    group: 'credentials',
    description:
      'Base64 key of exactly 32 bytes that seals every staff second-factor secret at rest with AES-256-GCM (NFR-024). Changing it invalidates the enrolled factors, so the operator resets each credential and the staff member enrols again.',
    secret: true,
    kind: 'base64key',
    required: true,
  },
  {
    name: 'STAFF_OPERATOR_INITIAL_PASSWORD',
    group: 'credentials',
    description:
      'One-time password the seed gives the first operator credential on a clean deployment (operations.md Staff sign-in, ADR-004). It is read only by "pnpm db:seed", stored as an Argon2id hash, and never echoed; set it before the first seed and remove it once the operator has signed in and reset the other credentials. An existing credential is never overwritten, so leaving it set is harmless but unnecessary.',
    secret: true,
    kind: 'text',
    required: false,
  },
  {
    name: 'STAFF_RESPONSE_STAFF_INITIAL_PASSWORD',
    group: 'credentials',
    description:
      'One-time password the seed gives the seeded response-staff credential on a clean deployment, so a response-staff member can sign in and enrol a second factor (operations.md Staff sign-in, C-092). It is read only by "pnpm db:seed", stored as an Argon2id hash, and never echoed; an existing credential is never overwritten, so removing it after the first seed is the normal end state.',
    secret: true,
    kind: 'text',
    required: false,
  },
  {
    name: 'RATE_LIMIT_WINDOW_MINUTES',
    group: 'limits',
    description:
      'The fixed window the identity limiter counters use, in minutes. A new window is a new counter; nothing slides (NFR-027). The submission, backing, comment and report caps are counted over a civil day by their own screens.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '15',
    min: 1,
    max: 1440,
  },
  {
    name: 'RATE_LIMIT_SIGN_IN_PER_NUMBER',
    group: 'limits',
    description:
      'Sign-in code requests allowed from one telephone number per window, before RATE_LIMITED (C-005).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_SIGN_IN_PER_ADDRESS',
    group: 'limits',
    description:
      'Sign-in code requests allowed from one source address per window. The action boundary consults it alongside the number cap (C-005).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '20',
    min: 1,
    max: 500,
  },
  {
    name: 'RATE_LIMIT_REGISTRATION_PER_NUMBER',
    group: 'limits',
    description:
      'Registration attempts allowed from one telephone number per window (C-002, NFR-027).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_REGISTRATION_PER_ADDRESS',
    group: 'limits',
    description:
      'Registration attempts allowed from one source address per window. Consulted by the action boundary alongside the number cap (C-002).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '20',
    min: 1,
    max: 500,
  },
  {
    name: 'RATE_LIMIT_REGISTRATION_RESEND_PER_NUMBER',
    group: 'limits',
    description:
      'Code resends allowed for one pending registration per window (C-004). The one-minute resend timer is separate and fixed.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_STAFF_SIGN_IN_PER_SUBJECT',
    group: 'limits',
    description:
      'Staff sign-in attempts allowed per subject per window, counted separately for a username and a source address (C-092). The five-failure lockout is fixed.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '10',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_DATA_REQUEST_PER_MEMBER',
    group: 'limits',
    description:
      'Data-rights requests one member may open per window. A duplicate open export is refused separately (C-035).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_DISPLAY_NAME_CHANGE_PER_MEMBER',
    group: 'limits',
    description: 'Display-name changes one member may make per window (C-033).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_SUBMISSION_PUBLISH_PER_MEMBER',
    group: 'limits',
    description:
      'Submissions one member may publish in one day, before RATE_LIMITED (C-014, NFR-027). Counted per account, over the civil day the form\'s "today" wording promises.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '10',
    min: 1,
    max: 100,
  },
  {
    name: 'RATE_LIMIT_SUBMISSION_PUBLISH_PER_WARD',
    group: 'limits',
    description:
      'Submissions one ward may publish in one day (C-014, NFR-027). Counted per ward. The assisted-intake allowance of forty per ward per day that FEAT-004 fixes is separate and stays fixed, not configured here.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '60',
    min: 1,
    max: 1000,
  },
  {
    name: 'RATE_LIMIT_BACKING_CREATE_PER_MEMBER',
    group: 'limits',
    description:
      'Backings one member may record in one day (C-017, NFR-027). Counted per account; a duplicate backing is refused separately.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '60',
    min: 1,
    max: 1000,
  },
  {
    name: 'RATE_LIMIT_BACKING_CREATE_PER_WARD',
    group: 'limits',
    description:
      'Backings one ward may record in one day (C-017, NFR-027). Counted per ward. The concentrated-backing rule C-085 fixes is separate and stays fixed, not configured here.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '300',
    min: 1,
    max: 2000,
  },
  {
    name: 'RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER',
    group: 'limits',
    description:
      'Comments one member may post in one day, before RATE_LIMITED (C-019, NFR-027). Counted per account, over the civil day the composer\'s "Too many comments today" wording promises. The default is the allowance this use case borrowed from the backing cap until the bucket was declared.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '60',
    min: 1,
    max: 500,
  },
  {
    name: 'RATE_LIMIT_COMMENT_PUBLISH_PER_WARD',
    group: 'limits',
    description:
      "Comments one ward may take in one day (C-019, NFR-027). Counted per ward, so a coordinated group cannot fill a single ward's discussion whatever cap each account keeps. The default is the allowance this use case borrowed from the backing cap until the bucket was declared.",
    secret: false,
    kind: 'integer',
    required: false,
    default: '300',
    min: 1,
    max: 2000,
  },
  {
    name: 'RATE_LIMIT_CONTENT_REPORT_PER_MEMBER',
    group: 'limits',
    description:
      'Reports one member may raise in one day, before RATE_LIMITED (C-022). Counted per account over the civil day the report control\'s "Too many reports today" wording promises; a duplicate report for the same item is answered as an idempotent replay rather than counted twice. C-022 names no per-ward cap, because a report is about one item.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5',
    min: 1,
    max: 100,
  },
  {
    name: 'CACHE_TTL_PUBLIC_PAGE_SECONDS',
    group: 'cache',
    description:
      'Lifetime of a cached public page. Short: NFR-001 measures the read path, and a publication invalidates the page explicitly.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '60',
    min: 5,
    max: 900,
  },
  {
    name: 'CACHE_TTL_WARD_REPORT_SECONDS',
    group: 'cache',
    description: 'Lifetime of a cached ward report read (NFR-002).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '300',
    min: 5,
    max: 3600,
  },
  {
    name: 'CACHE_TTL_COMMITMENT_REGISTER_SECONDS',
    group: 'cache',
    description: 'Lifetime of a cached commitment register read.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '120',
    min: 5,
    max: 3600,
  },
  {
    name: 'CACHE_TTL_PUBLIC_LEDGER_SECONDS',
    group: 'cache',
    description: 'Lifetime of a cached public ledger page (NFR-003).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '120',
    min: 5,
    max: 3600,
  },
  {
    name: 'CACHE_TTL_SEARCH_SECONDS',
    group: 'cache',
    description: 'Lifetime of a cached search result page (NFR-009).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '60',
    min: 5,
    max: 900,
  },
  {
    name: 'S3_ENDPOINT',
    group: 'storage',
    description:
      'S3-compatible endpoint for the object store (exports, report cards, handover snapshot, evaluation artefacts).',
    secret: false,
    kind: 'url',
    required: true,
    protocols: ['http:', 'https:'],
    requiresPath: false,
  },
  {
    name: 'S3_REGION',
    group: 'storage',
    description: 'Region the client signs requests with.',
    secret: false,
    kind: 'text',
    required: true,
  },
  {
    name: 'S3_BUCKET',
    group: 'storage',
    description:
      'Private bucket. Nothing in it is publicly readable; reads go through a signed URL.',
    secret: false,
    kind: 'bucket',
    required: true,
  },
  {
    name: 'S3_ACCESS_KEY_ID',
    group: 'storage',
    description: 'Access key for the object store.',
    secret: true,
    kind: 'text',
    required: true,
  },
  {
    name: 'S3_SECRET_ACCESS_KEY',
    group: 'storage',
    description: 'Secret key for the object store.',
    secret: true,
    kind: 'text',
    required: true,
  },
  {
    name: 'S3_FORCE_PATH_STYLE',
    group: 'storage',
    description:
      'true when the endpoint is an address rather than a per-bucket hostname, which is the case for the local store.',
    secret: false,
    kind: 'boolean',
    required: true,
  },
  {
    name: 'S3_SIGNED_URL_TTL_SECONDS',
    group: 'storage',
    description:
      'Lifetime of a signed read URL, in seconds. Short by design: C-036 mints one URL for one object, for one reader.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '900',
    min: 60,
    max: 604800,
  },
  {
    name: 'MEDIA_IMAGE_MAX_BYTES',
    group: 'media',
    description:
      'Largest accepted image in bytes. FEAT-015 fixes five megabytes; an operator may tighten the ceiling but never raise it above 5,242,880.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '5242880',
    min: 1024,
    max: 5_242_880,
  },
  {
    name: 'MEDIA_VIDEO_MAX_BYTES',
    group: 'media',
    description:
      'Largest accepted video in bytes. FEAT-015 fixes twenty-five megabytes; an operator may tighten the ceiling but never raise it above 26,214,400.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '26214400',
    min: 1024,
    max: 26_214_400,
  },
  {
    name: 'MEDIA_VIDEO_MAX_SECONDS',
    group: 'media',
    description:
      'Longest accepted video in whole seconds. FEAT-015 fixes thirty; an operator may tighten it but never raise it above 30.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '30',
    min: 1,
    max: 30,
  },
  {
    name: 'MEDIA_PROCESSING_TIMEOUT_MS',
    group: 'media',
    description:
      'Deadline for one image reduction or video transcode, in milliseconds. A run that passes it is abandoned and refused, never accepted late (NFR-017).',
    secret: false,
    kind: 'integer',
    required: false,
    default: '180000',
    min: 5000,
    max: 300000,
  },
  {
    name: 'MEDIA_SCANNER_PROVIDER',
    group: 'media',
    description:
      'Content safety scanner. "none" answers unavailable so nothing publishes unscanned; "local" is the EICAR-only development substitute; "http" is the external scanner.',
    secret: false,
    kind: 'enum',
    required: false,
    default: 'none',
    values: ['none', 'local', 'http'],
  },
  {
    name: 'MEDIA_SCANNER_URL',
    group: 'media',
    description:
      'Scanner endpoint the HTTP adapter posts media to. Required when MEDIA_SCANNER_PROVIDER is "http".',
    secret: false,
    kind: 'url',
    required: false,
    requiredWhen: scannerEnabled,
    protocols: ['http:', 'https:'],
    requiresPath: false,
  },
  {
    name: 'MEDIA_SCANNER_API_KEY',
    group: 'media',
    description:
      'Credential for the content safety scanner. Required when MEDIA_SCANNER_PROVIDER is "http"; never logged.',
    secret: true,
    kind: 'text',
    required: false,
    requiredWhen: scannerEnabled,
  },
  {
    name: 'MEDIA_SCANNER_TIMEOUT_MS',
    group: 'media',
    description:
      'Deadline for one scan call, in milliseconds. A scanner that does not answer inside it is unavailable, never clean.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '15000',
    min: 500,
    max: 60000,
  },
  {
    name: 'SMS_PROVIDER',
    group: 'sms',
    description:
      'SMS gateway behind the provider port. "none" holds every message with PROVIDER_NOT_CONFIGURED rather than pretending to deliver it.',
    secret: false,
    kind: 'enum',
    required: false,
    default: 'none',
    values: ['none', 'http'],
  },
  {
    name: 'SMS_API_URL',
    group: 'sms',
    description:
      'Gateway endpoint the HTTP SMS adapter posts to. Required when SMS_PROVIDER is "http".',
    secret: false,
    kind: 'url',
    required: false,
    requiredWhen: smsEnabled,
    protocols: ['http:', 'https:'],
    requiresPath: false,
  },
  {
    name: 'SMS_API_KEY',
    group: 'sms',
    description: 'Credential for the SMS gateway. Required when SMS_PROVIDER is "http".',
    secret: true,
    kind: 'text',
    required: false,
    requiredWhen: smsEnabled,
  },
  {
    name: 'SMS_SENDER_ID',
    group: 'sms',
    description:
      'Approved sender name the gateway shows the recipient. Required when SMS_PROVIDER is "http".',
    secret: false,
    kind: 'text',
    required: false,
    requiredWhen: smsEnabled,
  },
  {
    name: 'SMS_TIMEOUT_MS',
    group: 'sms',
    description: 'Per-attempt timeout for one SMS delivery, in milliseconds.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '8000',
    min: 1000,
    max: 30000,
  },
  {
    name: 'SMS_MAX_ATTEMPTS',
    group: 'sms',
    description:
      'Upper bound on delivery attempts for one message, including the first. The notification boundary owns the hold decision; this bounds the transport retry.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '3',
    min: 1,
    max: 5,
  },
  {
    name: 'SMS_BACKOFF_BASE_MS',
    group: 'sms',
    description: 'First retry delay in milliseconds; each further attempt doubles it.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '500',
    min: 100,
    max: 5000,
  },
  {
    name: 'SMS_BACKOFF_MAX_MS',
    group: 'sms',
    description: 'Ceiling on a single retry delay, in milliseconds.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '4000',
    min: 100,
    max: 30000,
  },
  {
    name: 'MODEL_PROVIDER',
    group: 'model',
    description:
      'Model provider behind the Inference Gateway. "none" switches every capability to its deterministic fallback.',
    secret: false,
    kind: 'enum',
    required: false,
    default: 'none',
    values: ['none', 'http'],
  },
  {
    name: 'MODEL_API_URL',
    group: 'model',
    description:
      'Provider endpoint the Inference Gateway calls. Required when MODEL_PROVIDER is "http".',
    secret: false,
    kind: 'url',
    required: false,
    requiredWhen: modelEnabled,
    protocols: ['http:', 'https:'],
    requiresPath: false,
  },
  {
    name: 'MODEL_API_KEY',
    group: 'model',
    description: 'Provider credential. Required when MODEL_PROVIDER is "http"; never logged.',
    secret: true,
    kind: 'text',
    required: false,
    requiredWhen: modelEnabled,
  },
  {
    name: 'MODEL_REGION',
    group: 'model',
    description:
      'Processing region named in the privacy notice (NFR-045). Required before inference is enabled, because the transfer is disclosed.',
    secret: false,
    kind: 'text',
    required: false,
    requiredWhen: modelEnabled,
  },
  ...modelCapabilityVariables(),
  {
    name: 'CONTACT_FORM_URL',
    group: 'contact',
    description:
      'The published external contact form the Contact screen opens in a new page (screens/27-contact.md, operations.md Resident). Required in every deployed environment; when it is absent the screen states the fallback mailbox and the rights route instead of rendering a dead link, so a local stack can boot without one.',
    secret: false,
    kind: 'url',
    required: false,
    protocols: ['http:', 'https:'],
    requiresPath: false,
  },
  ...featureFlagVariables(),
  {
    name: 'WORKER_HOST',
    group: 'worker',
    description:
      'Interface the worker probe listener binds to. Defaults to all interfaces inside the container.',
    secret: false,
    kind: 'text',
    required: false,
    default: '0.0.0.0',
  },
  {
    name: 'WORKER_PORT',
    group: 'worker',
    description: "The worker's own probe listener, separate from the web deployable (C-091).",
    secret: false,
    kind: 'integer',
    required: false,
    default: '3001',
    min: 1,
    max: 65535,
  },
  {
    name: 'WORKER_SHUTDOWN_GRACE_MS',
    group: 'worker',
    description: 'Time a running batch has after SIGTERM before its lock is released.',
    secret: false,
    kind: 'integer',
    required: false,
    default: '10000',
    min: 0,
    max: 300000,
  },
  {
    name: 'WORKER_SECRET',
    group: 'worker',
    description:
      'Secret every scheduled job is authorised by (C-083 to C-088 Auth). The worker holds it and presents it before a job body runs; a deployment without one fails boot rather than running an obligation unauthorised. A local placeholder is rendered for development only.',
    secret: true,
    kind: 'text',
    required: true,
  },
];

/** Every declared variable name, for a completeness assertion in the loader's tests. */
export const VARIABLE_NAMES: readonly string[] = VARIABLES.map((variable) => variable.name);

/** The group headings the example file renders. */
export const GROUP_HEADINGS: Readonly<Record<ConfigGroup, string>> = {
  postgres: 'Primary Database - PostgreSQL 16 (architecture.md: Data Stores)',
  redis: 'Read cache, sessions and rate-limit counters - Redis 7',
  session:
    'Sessions and one-time codes - timeouts only, never a cap the specification fixes (NFR-026)',
  credentials:
    'Staff credential material - password hashing and second-factor secret sealing (NFR-021, NFR-024)',
  limits: 'Rate limits - operator caps per bucket and subject (NFR-027, C-001)',
  cache: 'Cache lifetimes - one explicit expiry per key family (C-075, C-086)',
  storage: 'Object storage - S3-compatible, private bucket',
  media:
    'Evidence media - image and video ceilings, processing deadline and safety scanner (FEAT-015, NFR-030)',
  sms: 'SMS gateway - notification boundary transport (C-076)',
  model: 'Inference Gateway - pinned capability configuration (C-078, NFR-045)',
  contact:
    'Published contact channel - the external form the Contact screen opens (screens/27-contact.md)',
  flags: 'Feature flags - launch state per environment (release.md, C-069)',
  worker: 'Worker runtime - probe listener and shutdown (C-091)',
};

/** A value the schema accepted. */
export type ParsedValue =
  | { readonly ok: true; readonly value: string | number | boolean }
  | { readonly ok: false; readonly problem: string };

const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** A control character would be invisible in a value an operator reads. */
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validate one raw string against its declaration.
 *
 * A problem message names the rule and never quotes the value, because the value may be a secret
 * (`NFR-024`). Callers prefix it with the variable's name.
 *
 * @param spec - The declaration being satisfied.
 * @param raw - The candidate value, already trimmed by the caller? No: whitespace is checked here.
 * @returns The parsed value, or the reason it was refused.
 */
export function parseVariable(spec: VariableSpec, raw: string): ParsedValue {
  if (raw === '') return { ok: false, problem: 'must not be empty' };

  switch (spec.kind) {
    case 'text': {
      if (hasControlCharacter(raw)) {
        return { ok: false, problem: 'must not contain control characters' };
      }
      if (raw.length > 2048) return { ok: false, problem: 'must be at most 2048 characters' };
      if (raw.trim() === '') return { ok: false, problem: 'must not be whitespace only' };
      return { ok: true, value: raw };
    }

    case 'enum': {
      const values = spec.values ?? [];
      if (!values.includes(raw)) {
        return { ok: false, problem: `must be one of ${values.join(', ')}` };
      }
      return { ok: true, value: raw };
    }

    case 'boolean': {
      if (raw !== 'true' && raw !== 'false')
        return { ok: false, problem: 'must be "true" or "false"' };
      return { ok: true, value: raw === 'true' };
    }

    case 'integer': {
      if (!/^[0-9]+$/.test(raw)) return { ok: false, problem: 'must be a whole number' };
      const value = Number(raw);
      const min = spec.min ?? Number.MIN_SAFE_INTEGER;
      const max = spec.max ?? Number.MAX_SAFE_INTEGER;
      if (!Number.isSafeInteger(value) || value < min || value > max) {
        return { ok: false, problem: `must be between ${min} and ${max}` };
      }
      return { ok: true, value };
    }

    case 'bucket': {
      if (!BUCKET_NAME.test(raw)) {
        return {
          ok: false,
          problem:
            'must be 3-63 lower-case letters, digits, dots or hyphens, starting and ending alphanumeric',
        };
      }
      if (raw.includes('..')) return { ok: false, problem: 'must not contain two adjacent dots' };
      return { ok: true, value: raw };
    }

    case 'base64key': {
      // A symmetric key: base64 text that decodes to exactly 32 bytes (AES-256). Anything shorter is
      // refused here, so a deployment cannot boot on a weak key (`NFR-024`).
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) {
        return { ok: false, problem: 'must be base64 text' };
      }
      if (Buffer.from(raw, 'base64').length !== 32) {
        return { ok: false, problem: 'must decode to exactly 32 bytes' };
      }
      return { ok: true, value: raw };
    }

    case 'url': {
      if (raw !== raw.trim() || /\s/.test(raw)) {
        return { ok: false, problem: 'must not contain whitespace' };
      }
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        return { ok: false, problem: 'is not a valid URL' };
      }
      const protocols = spec.protocols ?? [];
      if (!protocols.includes(url.protocol)) {
        return { ok: false, problem: `must use the ${protocols.join(' or ')} scheme` };
      }
      if (url.hostname === '') return { ok: false, problem: 'must name a host' };
      if (spec.requiresPath === true && url.pathname.replace(/^\//, '') === '') {
        return { ok: false, problem: 'must name a database in its path' };
      }
      return { ok: true, value: raw };
    }

    default:
      return { ok: false, problem: `declares an unknown kind` };
  }
}

/**
 * Cross-field rules that a per-variable check cannot express.
 *
 * Only called once every declared value has passed its own check, and only ever given valid values.
 *
 * @param values - The accepted values, as strings.
 * @returns Problem messages, each naming a variable and never quoting a value.
 */
export function crossCheck(values: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];

  const base = Number(values.SMS_BACKOFF_BASE_MS ?? '0');
  const max = Number(values.SMS_BACKOFF_MAX_MS ?? '0');
  if (base > max) {
    problems.push('SMS_BACKOFF_BASE_MS must not exceed SMS_BACKOFF_MAX_MS');
  }

  return problems;
}
