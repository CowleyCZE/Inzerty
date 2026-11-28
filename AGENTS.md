# Repository Guidelines

## Project Structure & Module Organization
`Inzerty` is a monorepo. The React/Vite frontend lives in the repository root; UI code is mainly in `components/`, `hooks/`, `App.tsx`, and `index.tsx`. Backend code is under `backend/src/`, split into `controllers/`, `services/`, `scrapers/`, and `database/`. Keep tests close to the code they cover, usually as `*.test.ts` or `*.test.tsx`. Reference docs and notes are in `dokumentace/`.

## Build, Test, and Development Commands
- `npm run dev` starts the frontend locally.
- `npm run build` creates the frontend production bundle.
- `npm test` runs frontend tests.
- `cd backend && npm start` runs the API and WebSocket server.
- `cd backend && npm test` runs backend tests.
- `cd backend && npm run test:integration` runs the slower integration pass.

## Coding Style & Naming Conventions
Use TypeScript throughout. Follow the existing style: 2-space indentation, semicolons, and ES modules. Prefer PascalCase for React components and classes, camelCase for functions, hooks, and variables, and `*.repository.ts` / `*.service.ts` / `*.controller.ts` for backend layers. Match existing filenames such as `MatchCard.tsx` or `scraping.service.ts`.

## Testing Guidelines
Use Vitest for unit and component tests. Keep tests beside the implementation and name them after the subject under test, for example `useWebSocket.test.ts` or `MatchCard.test.tsx`. Prioritize focused tests for scraper parsing, repository behavior, and UI state changes. Run the relevant package test command before changing shared logic.

## Commit & Pull Request Guidelines
Git history uses short, conventional-style summaries, often with a type prefix such as `feat:`, `refaktoring:`, or `feat(test):`. Keep commits narrow and descriptive. Pull requests should explain what changed, why, and how it was verified. Include screenshots for UI changes and mention backend or database side effects.

## Configuration & Safety Notes
Do not commit secrets. Backend settings are loaded from `backend/.env`; keep local-only values there. Scraper changes must be verified against current live markup, because Bazoš selectors and URLs change often.

## Agent Workflow
Work directly in the relevant layer and avoid broad refactors unless they are needed to fix the issue. Prefer `rg` for search and `apply_patch` for edits. Before finishing, run the smallest test that covers the change, then a broader package test if the change touches shared code or runtime behavior. For scraper work, confirm the live HTML and URL shape first, then update selectors, URL builders, and only after that validate with the backend.
