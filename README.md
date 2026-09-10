# CardioSentinel

CardioSentinel is a physiological monitoring and early-warning prototype. The frontend now has a React application shell, with the existing anatomical heart preserved while the migration proceeds incrementally.

Repository: [devangshupandey2025-stack/AYU](https://github.com/devangshupandey2025-stack/AYU).

## Current phase and branch

**Phase 2 — React foundation: complete locally.** Phase 3 has not started.

Branch: `feat/p02-react-foundation`, based on `docs/p01-frontend-audit` (Phase 1 commit `0bee97c`). Phase 1 has not been merged into `main`, so this is a dependent branch. Publishing or merging requires separate user approval.

## What changed in Phase 2

- Added React, TypeScript with strict checking, Vite, and React Router.
- Introduced an application layout, navigation, route-change focus, a skip link, and an unknown-page fallback.
- Added separate landing and patient dashboard page components.
- Separated shared style tokens, application styles, and page styles from the existing heart stylesheet.
- Preserved the existing heart in `legacy.html`, embedded on the landing page with a standalone link.
- Added a production build containing both HTML entries and the unchanged GLB assets.

The heart is still vanilla Three.js. Its JavaScript, CSS, and model files are unchanged from Phase 1. The legacy HTML removes the old `node_modules` import map because Vite now resolves and bundles those module imports. React Three Fiber, new scroll choreography, and live monitoring are not implemented in this phase.

## Run locally

Requires Node.js 22.12 or newer and npm. Dependencies are locked in `package-lock.json`.

```sh
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:5173/).

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite on loopback port 5173 |
| `npm start` | Alias for the development server |
| `npm run typecheck` | Run strict TypeScript checking |
| `npm run build` | Type-check and build both HTML entries into `dist/` |
| `npm run preview` | Serve the production build on loopback port 4173 |

Ports are strict to avoid silently opening another server. If a port is occupied, explicitly choose another, for example `npm run preview -- --port 4175`.

## Routes

| Route | Current behavior |
| --- | --- |
| `/` | React landing shell containing the existing interactive heart |
| `/legacy.html` | Standalone original heart experience, bundled by Vite |
| `/dashboard` | Monitoring overview with an explicit not-connected/no-data state |
| `/dashboard/:patientId` | Patient route shell displaying the requested ID, without claiming a patient record exists |
| Other application paths | Page-unavailable view with a route home |

No patient values, risk scores, demo records, or telemetry are fabricated. The heart animation is simulated and labeled as educational.

A future production host must serve `index.html` for application routes such as `/dashboard/:patientId`, while serving `/legacy.html`, `/assets/*`, and `/models/*` as real files. Vite development and preview servers support the tested route refreshes. Hosting has not been configured or deployed. The current asset URLs assume deployment at the domain root; a subpath deployment needs an explicit base-path change and verification.

## Architecture

```text
src/
  main.tsx                  React entry and router provider
  app/App.tsx               Shared layout and route definitions
  pages/
    LandingPage.tsx          Temporary legacy-heart document boundary
    LandingPage.css
    PatientDashboard.tsx    Monitoring route shell
    PatientDashboard.css
  styles/
    tokens.css              Shared colors, font, and layout variables
    global.css              Application layout and common styles
legacy.html                 Preserved heart markup, processed by Vite
js/                         Unchanged vanilla Three.js implementation
css/style.css               Unchanged heart document styles
models/                     Unchanged anatomical GLB files
vite.config.ts              Two HTML build entries and explicit GLB emission
tsconfig.json               Strict typing for new application/configuration
```

The iframe is a temporary migration boundary, not a second heart implementation. It keeps legacy CSS and renderer initialization out of React lifecycle management. Leaving the landing route removes that document; returning creates a fresh heart experience. Legacy selection and orbit state are intentionally not persisted across routes at this stage. Replace this boundary during the dedicated R3F/parity phases, not through a parallel heart rewrite.

The production application and legacy heart have separate bundles. Opening a dashboard route directly does not load the heart document. The model build plugin emits the original files at their existing runtime paths; it does not modify anatomy or geometry.

## Dependencies

Installed and locked for this phase:

| Package | Version |
| --- | --- |
| React / React DOM | 19.3.0 |
| React Router DOM | 7.18.3 |
| Vite | 8.3.0 |
| Vite React plugin | 6.1.1 |
| TypeScript | 7.0.2 |
| React / React DOM type definitions | 19.3.0 |
| Node type definitions | 22.20.2 |
| Three.js, retained | 0.185.1 |

No R3F, drei, animation, chart, or state-management packages were added.

## Validation

- `npm run build` passed, including strict TypeScript checks and both HTML entries.
- Both production GLBs match the original model files byte for byte.
- Legacy JavaScript, CSS, and GLB files are unchanged relative to Phase 1.
- Built HTML entries no longer rely on a served `node_modules` directory.
- Browser checks confirmed the development landing renders the heart and navigation opens the no-data dashboard.
- Direct patient navigation and refresh were verified in both development and production preview.
- The unknown-route fallback was checked in development.
- Production preview loaded the landing document and monitoring routes successfully.

These are Phase 2 foundation checks, not completion of the full heart parity, mobile, accessibility, lifecycle, or performance acceptance matrices. No automated browser test suite or lint command is configured yet.

## Known limitations and next phase

The legacy heart bundle is approximately 648 kB minified and triggers Vite's 500 kB chunk warning. It is separate from the approximately 262 kB application bundle; deeper optimization remains for the planned performance phase.

Phase 1's existing issues remain: selection-driven movement, static wireframe/point overlays during chamber movement, resize FOV differences, hardcoded heartbeat timing, incomplete reduced-motion handling, and listener/asynchronous-load cleanup concerns. Historical diagnostic scripts have stale paths or assumptions and are not a passing test suite. Model redistribution rights remain undocumented in the project.

Next is Phase 3: introduce the R3F foundation and its asset/lifecycle boundaries. It has not been started. Dashboard components, backend contracts, transport, and real patient monitoring belong to later phases.

## Branch documentation policy

Every phase or feature branch maintains its own version of this root `README.md`. Update it whenever scope, functionality, setup, dependencies, architecture, or validation changes. Before review, state the actual branch, completed work, validation evidence, limitations, and next integration points. Keep planned work distinct from implemented capabilities.

The two local reference documents, `CARDIOSENTINEL_ROADMAP.md` and `docs/audit/FRONTEND_AUDIT.md`, remain excluded by `.gitignore` and must not be committed or pushed. GitHub operations require explicit user approval.

## Prototype scope

CardioSentinel is an educational/research monitoring and decision-support prototype, not a diagnostic medical device or a replacement for clinical assessment. Future patient priority must remain distinct from data confidence and must not imply disease probabilities.
