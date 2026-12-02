import type { NextConfig } from 'next';

/**
 * Configuration for the single deployable (`architecture.md`: one application, public record plus
 * role-scoped console in the same release).
 *
 * Two choices here are load-bearing for the area manifests:
 *
 * - `transpilePackages` lists every workspace package that `apps/web` imports. Area packages export
 *   their TypeScript source (see each `packages/*\/package.json` `exports` field) so that the
 *   monorepo has one copy of each module and no stale build output can be served; Next compiles
 *   them as if they were first-party code.
 * - `output: "standalone"` produces the self-contained server bundle the container image ships,
 *   which is what makes the deployable reproducible outside the workspace (`architecture.md`,
 *   Deployment Topology: Docker containers, single Nigerian region).
 * - `serverExternalPackages` keeps the media stack out of the compiled server. Sharp loads a
 *   native `.node` binding and `ffmpeg-static`/`ffprobe-static` resolve a platform binary from
 *   their package directory at run time (`FEAT-015`, `NFR-017`). Left to the bundler, those
 *   package directories are rewritten to a synthetic `/ROOT/...` path that exists only in the
 *   build, so the first image or video upload fails in a deployed bundle. External packages are
 *   traced into the standalone output as real directories, which is what `scripts/verify/media-check.mjs`
 *   boots and exercises.
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@odp/ui', '@odp/domain', '@odp/db', '@odp/inference', '@odp/platform'],
  serverExternalPackages: ['sharp', 'ffmpeg-static', 'ffprobe-static'],
  // Outside a package the tracer can follow statically: sharp's platform binding is a native
  // addon beside libvips shared libraries, and the ffmpeg/ffprobe packages ship a platform binary.
  // The tracer copies the JS but can miss the shared libraries, which is a `dlopen` failure at the
  // first upload rather than at build. These globs are the pnpm store for the platform this build
  // installs, so a Linux build of the same tree carries the Linux binaries.
  outputFileTracingIncludes: {
    '/**': [
      '../../node_modules/.pnpm/@img+*/node_modules/@img/**/*',
      '../../node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/**/*',
      '../../node_modules/.pnpm/ffprobe-static@*/node_modules/ffprobe-static/**/*',
    ],
  },
};

export default nextConfig;
