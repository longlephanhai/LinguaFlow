# ARCHITECTURE.md — LinguaFlow

> LinguaFlow is an AI-assisted English vocabulary learning system consisting of a Chrome Extension (contextual word capture) and a Web app (spaced review, AI-generated quizzes, AI chat/writing practice), built on Gemini API.

## 1. High-Level Architecture

**Pattern: Monolith.** One NestJS backend service serves both the Web app and the Extension. No microservices/serverless split — appropriate for team size 1 and MVP stage. Revisit only if a single module (e.g., AI usage) needs independent scaling.

```
┌─────────────┐      ┌──────────────┐
│  Web (React) │─────▶│              │
└─────────────┘      │   NestJS     │──────▶ MongoDB (Mongoose)
┌─────────────┐      │  Monolith    │
│ Extension    │─────▶│   (REST)     │──────▶ Gemini API (via AiModule)
│ (CRXJS)      │      └──────────────┘
└─────────────┘
```

- **Web** and **Extension** are two independent frontend clients calling the **same REST API**. Neither talks to MongoDB or Gemini directly.
- **NestJS backend** is the single source of truth for auth, data, and AI orchestration.
- **Gemini** is never called from the frontend — API key must never ship to a browser context (Extension or Web).

## 2. Component Map

| Component | Responsibility |
|---|---|
| `frontend/` (React + TS + Vite) | SPA: Dashboard, Vocabulary Manager, Flashcard Review, Quiz, AI Chat, Writing Review, Settings, Video Study Room (P2) |
| `extension/` (CRXJS: React + TS + Vite, Manifest V3) | `content script`: detects text selection, shows inline popup UI, injects video subtitle overlay layer (P2). `background` (service worker): holds auth token, proxies API calls. `popup`: extension toolbar icon UI |
| `backend/` (NestJS + TS) | REST API. Modules: `AuthModule`, `UsersModule`, `VocabularyModule`, `ReviewModule`, `QuizModule`, `ChatModule`, `WritingModule`, `DashboardModule`, `VideoModule` (P2), `DictationModule` (P2), `ShadowingModule` (P2), `ReaderModule` (P3), `VoiceModule` (P3), `SpatialModule` (P3), `AiModule` |
| MongoDB | Persistence — see `DATA-SCHEMA.md` |
| Gemini API | Called only through `AiModule` — never imported directly in other modules |

## 3. Repository Layout

Flat structure — 3 independent apps at the root level, each with its own `package.json`, `tsconfig.json`, and dependency management. No workspace orchestrator (no Turborepo/Nx/Lerna). Each app manages its own TypeScript types and DTOs internally.

```
linguaflow/
├── backend/             # NestJS — standalone Node project
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       └── modules/
│           ├── auth/
│           ├── users/
│           ├── vocabulary/
│           ├── review/
│           ├── quiz/
│           ├── chat/
│           ├── writing/
│           ├── dashboard/
│           ├── video/       # P2: VideoModule (YouTube transcript fetcher & parser)
│           ├── dictation/   # P2: DictationModule (listening typing sessions)
│           ├── shadowing/   # P2: ShadowingModule (voice recording & speech scoring)
│           ├── reader/      # P3: ReaderModule (article parser & vocabulary discovery)
│           ├── voice/       # P3: VoiceModule (scenario conversation & speaking practice)
│           ├── spatial/     # P3: SpatialModule (3D spatial preposition scenarios)
│           └── ai/          # AiModule — Gemini wrapper, provider-agnostic
├── frontend/            # React + Vite — standalone Node project
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
├── extension/           # CRXJS (React + Vite, Manifest V3) — standalone Node project
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── content/         # content script (selection listener + video player overlay)
│       ├── background/      # service worker
│       └── popup/           # toolbar popup
└── docs/
```

> **Type sharing strategy:** Each app defines its own request/response types matching `API-CONTRACTS.md`. If a DTO drifts, the API contract doc is the single source of truth — not a shared package.

## 4. Auth Flow (shared between Web and Extension)

- **Mechanism: JWT bearer token.** Chosen over cookie-session because the Extension calls the API from a `chrome-extension://` origin — cookies don't work reliably cross-origin for MV3 service workers.
- `POST /auth/login` → returns `{ accessToken, refreshToken, user }`.
- **Web** stores `accessToken` in memory (React state/context) + `refreshToken` in `httpOnly` cookie if same-domain deployment is possible, otherwise `localStorage` as MVP fallback.
- **Extension** stores both tokens in `chrome.storage.local` (not `localStorage` — not available in service workers).
- All API requests: `Authorization: Bearer <accessToken>` header.
- `accessToken` short-lived (e.g., 15 min); `POST /auth/refresh` issues a new one using `refreshToken`.
- Extension `background` service worker owns token refresh; `content` script requests the token from `background` via `chrome.runtime.sendMessage`.

## 4.1 Authorization (Single-Learner Ownership)

- **Self-Scoped JWT Auth:** `JwtStrategy` validates the bearer token, confirms the user exists (`isDeleted: false`), and attaches `{ userId, email }` to the request.
- **Strict Ownership Enforcement:** Every protected endpoint uses `JwtAuthGuard` + `@CurrentUser('userId')` to scope all queries and mutations strictly to the authenticated learner (`userId`), including `/users/me` profile and settings routes. No multi-tenant RBAC roles or permissions are used.

## 5. Data Flow — Contextual Capture (core loop)

1. User selects text on any webpage (or clicks subtitle word in video) → `content script` captures `selectedText` + minimum surrounding context (and timestamp if video).
2. `content script` → `background` → `POST /vocabulary/lookup { selectedText, contextText, sourceUrl }`.
3. `VocabularyController` → `AiModule.explainInContext()` → Gemini → `{ meaning, example }`.
4. Response is cached (see §7) and returned to the Extension popup UI.
5. User clicks Save → `POST /vocabulary/occurrences` → backend resolves/creates `vocabularyItem` → `meaning` → `occurrence` (see `DATA-SCHEMA.md` — never flattened, stores `mediaMetadata` if captured from video).

## 6. AI Layer — Provider-Agnostic by Design

- `AiModule` exposes an interface:
  ```ts
  interface AIProvider {
    explainInContext(selectedText: string, contextText: string): Promise<{ meaning: string; example: string }>;
    generateQuiz(occurrences: OccurrenceDto[], count: number): Promise<QuizQuestionDto[]>;
    chat(history: ChatMessageDto[], message: string): Promise<string>;
    reviewWriting(text: string): Promise<{ feedback: string; suggestions: string[] }>;
    evaluateSpeech(targetText: string, speechInput: string): Promise<SpeechEvaluationDto>; // P2
  }
  ```
- `GeminiProvider implements AIProvider` is the only place the Gemini SDK is imported.
- No other module (Vocabulary, Quiz, Chat, Writing, Shadowing) may import the Gemini SDK directly — enforced in `PROJECT-RULES.md`.
- Swapping providers later = writing a new class implementing `AIProvider`, no changes elsewhere.

## 7. Caching & Rate-Limiting (cost control)

- **Lookup cache:** hash `(selectedText + contextText)` → cache Gemini response for repeated lookups of the same occurrence (e.g., MongoDB collection `aiCache` with TTL index, 7 days). Avoids paying Gemini twice for the same sentence.
- **Rate limiting:** NestJS `@nestjs/throttler` (`ThrottlerModule` + `UserThrottlerGuard` tracking per `req.user.userId` after `JwtAuthGuard`) enforces per-user limits on AI-heavy endpoints:
  - `/vocabulary/lookup`: 100/day (`THROTTLE_LOOKUP_LIMIT`)
  - `/quiz/generate`: 10/day (`THROTTLE_QUIZ_LIMIT`)
  - `/chat/message`: 50/day (`THROTTLE_CHAT_LIMIT`)
  - `/writing/review`: 30/day (`THROTTLE_WRITING_LIMIT`)
  - `/shadowing/evaluate`: 50/day (`THROTTLE_SHADOWING_LIMIT`)
  - `/reader/parse`: 30/day (`THROTTLE_READER_LIMIT`)
  - `/voice/start`: 30/day (`THROTTLE_VOICE_START_LIMIT`)
  - `/voice/turn`: 100/day (`THROTTLE_VOICE_TURN_LIMIT`)
- Exact numbers and TTL (`THROTTLE_TTL_MS`, default `86400000` ms) are configurable via env vars — tune after observing real Gemini cost. Exceeding a limit returns HTTP `429` mapped to `RATE_LIMITED`.

## 8. Extension Privacy Boundary (enforced at architecture level)

- `content script` only activates on the browser's native `selectionchange`/`mouseup` event with non-empty selection — **never** on page load or scroll.
- Context capture = selected text + immediate parent element's text (or N characters before/after) — **never** `document.body.innerText` or full DOM serialization.
- This boundary is a hard constraint from `PRD.md` — any implementation that reads the full page must be rejected in review.

## 9. Review Scheduling Algorithm (decision made at this phase)

- **Algorithm: simplified SM-2** (SuperMemo-2), same family used by Anki — well-documented, easy to implement, good enough for MVP (no need to design a custom algorithm).
- Stored per `occurrence`: `easeFactor` (default 2.5), `intervalDays`, `repetitions`, `dueDate`.
- On review result (`remembered: boolean`):
  - If `remembered = false`: `repetitions = 0`, `intervalDays = 1`.
  - If `remembered = true`: `repetitions += 1`; `intervalDays = repetitions === 1 ? 1 : repetitions === 2 ? 6 : round(intervalDays * easeFactor)`; `easeFactor` adjusted slightly upward (min 1.3).
- `dueDate = today + intervalDays`. `GET /review/due` queries `occurrences` where `dueDate <= now`.
- This lives in `ReviewModule`, pure TypeScript function (no AI involved) — fully unit-testable.

## 10. Open Items Resolved at This Phase

- ✅ SRS algorithm → simplified SM-2 (§9)
- ✅ Auth mechanism → JWT bearer, shared Web/Extension (§4)
- ✅ Repo structure → flat sibling directories (§3)
- ⬜ Still open: exact rate-limit numbers (tune post-launch), whitelisted vs. all websites for Extension (deferred — MVP assumes all websites).

## 11. Phase 2 Architecture — Video Streaming, Dictation & Speech Shadowing

### 11.1 Video Overlay & Subtitle Injection (Extension)
- **Player Anchoring:** Content script detects `<video>` element on YouTube / Netflix.
- **Overlay Container:** Injects an isolated, non-intrusive container (`#linguaflow-yt-subtitles`) aligned with the player viewport.
- **Dual Track Synchronization:** Synchronizes English (`text`) and Vietnamese (`translation`) cue lines using the video element's `timeupdate` event.
- **Server-Side Vietnamese Translation:** `VideoService` resolves Vietnamese translations alongside the English track (via native `vi` track, YouTube `tlang=vi`, or server-side batch translation fallback when `tlang` is rate-limited/unavailable) and caches them in `videoTranscripts`. The Extension never calls third-party translation APIs directly from the browser.
- **Live Subtitle Customization:** Users configure display mode (`bilingual` | `primary_only` | `translation_only` | `off`), primary/secondary font sizes, primary/secondary text colors, background opacity, bottom offset, and max width from the In-Page Study Panel. Settings persist in `chrome.storage.local` (`subtitleSettings`) and apply immediately via CSS custom properties without `innerHTML`.
- **Interactive Tokens:** Subtitle sentences are tokenized using regex word boundaries. Each word is a clickable `<span>` element. Clicking dispatches an auto-pause to the underlying video and positions the contextual lookup popup.

### 11.2 Dictation Architecture
- **Cue Looping:** Video playback range is clamped to `[cue.startSeconds, cue.endSeconds]`.
- **Real-Time Diff Engine:** Pure client-side character-matching algorithm compares typed buffer against target subtitle string without server latency.

### 11.3 Speech Shadowing & AI Pronunciation Architecture
- **Audio Capture:** Uses browser Web Audio API / `MediaRecorder` with standard audio format.
- **Speech Evaluation Pipeline:**
  1. Frontend captures user voice recording.
  2. Frontend performs initial fast client-side Speech-to-Text via Web Speech API (`SpeechRecognition`).
  3. Audio or transcript is submitted to `POST /shadowing/evaluate`.
  4. Backend `ShadowingModule` orchestrates evaluation through `AiModule.evaluateSpeech()`, scoring word stress, omission, and pronunciation accuracy against the reference cue.

## 12. Phase 3 Architecture — Authentic Reading, Daily Scenarios & Mobile PWA

### 12.1 Article & Story Reader Architecture
- **Document & Text Parsing:**
  - Accepts pasted text or uploaded documents (TXT, PDF) up to 20,000 words.
  - Backend `ReaderService` parses raw text into structured paragraphs and sentences using natural language sentence boundary tokenization.
- **In-Reader Tokenization & Contextual Discovery:**
  - Frontend renders a distraction-free typography reading view with clickable word tokens.
  - Clicking any word invokes the existing `POST /vocabulary/lookup` flow with its enclosing sentence context.
  - Automatically identifies useful vocabulary across the text and renders subtle highlight indicators to guide learner focus.
- **Direct 3-Layer Ingestion:**
  - 1-click saving commits selected occurrences directly into the 3-layer data model (`VocabularyItem` → `Meaning` → `Occurrence`), preserving the article title and URL as source metadata.

### 12.2 Daily Life Scenario Dialogue Engine in `AiModule`
- **Scenario Presets:**
  - Curated daily situations: Ordering at a Cafe, Hotel & Travel Inquiries, Meeting Friends, Everyday Casual Chats.
  - User can interact via voice (Web Speech API) or text input.
- **Active Due Vocabulary Injection:**
  - Injects top 5–10 due vocabulary items from the user's SRS bank into the prompt context.
  - Directs Gemini to steer the conversation naturally into contexts that encourage the user to use the target words.
- **Natural Phrasing Feedback (No Exam Scores):**
  - Generates warm, constructive guidance on natural native expressions and idiomatic phrasing ("A native speaker might say...").
  - Tracks target vocabulary activation without rigid test band descriptors.

### 12.3 PWA & Offline-First SRS Caching Strategy
- **Client Architecture:** Configured via `vite-plugin-pwa` with custom Service Worker caching.
- **Local Persistence:** Due review cards (`GET /review/due`) are cached in browser `IndexedDB`.
- **Review Queue:** Flashcard review submissions during offline periods are saved to an offline mutation queue. When `window.navigator.onLine` fires, background sync replays queued `POST /review/:id/result` calls sequentially to update Mongoose.

## 13. Deployment & CI/CD Topology

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the complete infrastructure and pipeline specification:
- **Backend Hosting & IaC:** Containerized NestJS (`linux/amd64`) published to **public GHCR** (`ghcr.io/longlephanhai/linguaflow-backend`) and provisioned on **Render** via **Terraform** (`render-oss/render`).
- **Frontend Hosting:** React + Vite PWA deployed on **Vercel** (`VITE_API_URL` + SPA fallback rewrite).
- **Database:** Managed **MongoDB Atlas** cluster (`MONGODB_URI`).
- **CI/CD:** **GitHub Actions** automates lint/unit/E2E checks across all 3 apps, builds and pushes backend Docker images to GHCR with Render Deploy Hook rollouts (`imgURL` pinned to commit SHA), and validates Terraform formatting/syntax under `infra/` (while `terraform apply` runs locally).
