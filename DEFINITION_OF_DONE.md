# Definition of Done

Every applicable item below is a gate, not a suggestion.

## Implementation and tests

- The change satisfies the requested outcome and respects the hard rules in [AGENTS.md](AGENTS.md) (Varlock-declared
  environment variables in `.env.schema`, no printed or committed secrets, deterministic simulation behind `rand(state)`
  and the input driver path, code-generated pixel art, and Vercel Sandbox isolation for model-generated build code).
- Meaningful co-located tests (`*.test.ts`) cover new or changed behavior.
- `bun run check` passes cleanly locally and in CI (`.github/workflows/check.yml`): Biome (`lint`), Varlock codegen and
  TypeScript (`typecheck`), `bun test`, `knip`, Varlock secret scan (`scan`), generated-file checks (`check:generated`),
  and `next build`, plus the `gitleaks` history scan.

## Documentation, media, and handoff

- Affected documentation ([docs/tooling.md](docs/tooling.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
  [AGENTS.md](AGENTS.md)) matches shipped behavior.
- Pull requests that change anything a player or reviewer can see carry before/after screenshots and, for behavior, a
  narrated walkthrough (`bun run walkthrough`); code-only changes attach the verifier contact sheet (`verify-out/sheet.png`)
  per [AGENTS.md](AGENTS.md#git-and-pull-requests). Never commit evidence media.
- Independent code review and specification checks completed on the final head with all valid findings resolved, CI and
  Vercel checks green, and the publication guard clean (this repository is public).
- Any local `.agent/HANDOFF.md` is current (or removed once merged).

## Live verifier

The live verifier exercises the game as its player would and runs twice: before handoff and, for a `merged` delivery,
again on the live deployment after the merge. Stubbed or sample responses do not stand in for real provider paths.

### Before handoff

- **UI, gameplay, and rendering changes:** run the headed visual verifier against a local production build
  (`bun run build && bun run with-server -- 3720 bun run verify:visual -- --url http://localhost:3720`) or the Vercel
  preview URL, and inspect `verify-out/sheet.png`. Do not pass `--headless` for visual sign-off (`e2e/verify-visual.mjs`
  marks headless passes as non-visual).
- **Sprite rendering, kit, or sandbox runner changes:** run `bun run check:pixels` in Vercel Sandbox against a matching
  `VERCEL_SANDBOX_SNAPSHOT_ID` (requires Vercel auth; see [docs/tooling.md](docs/tooling.md#rendering-needs-vercel-auth)).
  Whenever a change requires rebuilding the snapshot (including `pipeline/kit/kit.ts`, `pipeline/render/`, or the
  pinned Bun version in `pipeline/runner-bundle.ts`), also rebuild it (`bun run sandbox:snapshot`), ensure the Vercel
  preview environment uses that matching `VERCEL_SANDBOX_SNAPSHOT_ID`, and confirm a live creature or building
  generation/render succeeds through the preview deployment.
- **Creature, building, director, or play-recording API changes:** `e2e/verify-visual.mjs` stubs `**/api/creatures/**`,
  `**/api/buildings/**`, `**/api/director`, and `**/api/plays` so visual runs never call live providers. Changes to
  those paths also require playing a live night against the Vercel preview deployment (or a local server configured with
  real provider credentials through `.env.local` and Varlock) to verify real provider responses and Blob recording.

### After merge (`merged` delivery)

- For changes affecting the deployed app, visual rendering, sprites, or live API routes:
  1. Wait for `.github/workflows/check.yml` and Vercel's production deployment for the merge commit to finish.
  2. Run the headed visual verifier against the live production site
     (`bun run verify:visual -- --url https://lampwarden.vercel.app`) and inspect `verify-out/sheet.png`.
  3. For sprite rendering, kit, or sandbox changes, confirm `bun run check:pixels` passes on the merged commit;
     whenever the change requires rebuilding the snapshot (including `pipeline/kit/kit.ts`, `pipeline/render/`, or the
     pinned Bun version in `pipeline/runner-bundle.ts`), confirm Vercel production's `VERCEL_SANDBOX_SNAPSHOT_ID`
     matches the rebuilt snapshot and verify a live creature or building generation/render succeeds through
     `https://lampwarden.vercel.app`.
  4. For creature, building, director, or play-recording API changes, play a live night on
     `https://lampwarden.vercel.app` and confirm real provider responses and play recording succeed end to end.
- For docs- or CI-only changes that do not alter the deployed app, confirm the merged files and passing `check.yml` and
  `Vercel` checks on `main`.
