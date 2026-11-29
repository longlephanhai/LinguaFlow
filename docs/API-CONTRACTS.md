# API-CONTRACTS.md — LinguaFlow

> REST contract between Web/Extension clients and the NestJS backend. Update this file **before** implementing a new endpoint (see `PROJECT-RULES.md`).

## Response Envelope (all endpoints)

```ts
// Success
{ "success": true, "data": { ... } }

// Error
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "email is required" } }
```

## Auth

**`POST /auth/register`**
Request: `{ "email": "a@b.com", "password": "..." }`
Response: `{ "accessToken": "...", "refreshToken": "...", "user": { "id": "...", "email": "..." } }`

**`POST /auth/login`** — same shape as register.

**`POST /auth/refresh`**
Request: `{ "refreshToken": "..." }`
Response: `{ "accessToken": "..." }`

**`POST /auth/logout`** → `{ "success": true }`

**`GET /auth/me`** (Bearer token required) → `{ "id": "...", "email": "...", "displayName": "...", "avatarUrl": null, "settings": {...} }`

## Users

**`GET /users/me`** (Bearer token required)
Response: `{ "_id": "...", "email": "...", "displayName": "...", "avatarUrl": null, "settings": {...} }`

**`PATCH /users/me`** (Bearer token required)
Request: `{ "displayName"?: "...", "avatarUrl"?: "..." }`
Response: `{ "_id": "...", "email": "...", "displayName": "...", "avatarUrl": "...", "settings": {...} }`

**`PATCH /users/me/settings`** (Bearer token required)
Request: `{ "dailyReviewGoal"?: 20, "quizDefaultCount"?: 10, "timezone"?: "UTC" }`
Response: `{ "_id": "...", "email": "...", "displayName": "...", "avatarUrl": "...", "settings": {...} }`

## Vocabulary

**`POST /vocabulary/lookup`** — Extension capture step (does NOT save, just explains)
Request: `{ "selectedText": "scale", "contextText": "...we need to scale this system...", "sourceUrl": "https://..." }`
Response: `{ "meaning": "to increase in size or amount proportionally", "example": "The startup needs to scale its infrastructure.", "cached": false }`

**`POST /vocabulary/occurrences`** — Save step (creates item/meaning/occurrence chain as needed)
Request: `{ "lemma": "scale", "meaning": "...", "example": "...", "sentence": "...", "sourceUrl": "...", "tags"?: ["#preposition-of-movement"], "mediaMetadata"?: { "provider": "youtube" | "netflix", "videoId": "...", "timestampSeconds": 102, "videoTitle": "..." } }`
Response: `{ "occurrenceId": "...", "vocabularyItemId": "...", "meaningId": "..." }`

**`GET /vocabulary`** — list grouped by item
Response: `{ "items": [{ "id": "...", "lemma": "scale", "meaningsCount": 2, "occurrencesCount": 3 }] }`

**`GET /vocabulary/:itemId/occurrences`**
Response: `{ "occurrences": [{ "id": "...", "sentence": "...", "sourceUrl": "...", "meaning": "...", "example": "...", "tags": ["#preposition-of-movement"], "capturedAt": "..." }] }`

**`PATCH /vocabulary/occurrences/:id`**
Request: `{ "sentence"?: "...", "meaning"?: "..." }` → `{ "success": true }`

**`DELETE /vocabulary/occurrences/:id`** → `{ "success": true }`

## Review

**`GET /review/due`**
Response: `{ "occurrences": [{ "id": "...", "lemma": "scale", "partOfSpeech": "verb", "selectedText": "scaling", "sentence": "...", "meaning": "...", "example": "...", "tags": ["#preposition-of-movement"], "sourceUrl": "...", "sourceTitle": "...", "mediaMetadata": { "provider": "youtube", "videoId": "...", "timestampSeconds": 102, "videoTitle": "..." } | null }] }`

**`POST /review/:occurrenceId/result`**
Request: `{ "remembered": true }`
Response: `{ "nextDueDate": "2026-09-27T00:00:00Z", "intervalDays": 6 }`

**`PATCH /review/:occurrenceId/suspend`**
Request: `{ "suspended": true }`
Response: `{ "success": true, "suspended": true }`

**`POST /review/sync`**
Synchronise queued offline review results in batch.

Request:
```json
{
  "items": [
    {
      "occurrenceId": "651a...",
      "remembered": true,
      "reviewedAt": "2026-11-11T14:00:00.000Z"
    }
  ]
}
```

Response:
```json
{
  "syncedCount": 1,
  "results": [
    {
      "occurrenceId": "651a...",
      "nextDueDate": "2026-11-17T14:00:00.000Z",
      "intervalDays": 6,
      "easeFactor": 2.5,
      "repetition": 1
    }
  ]
}
```

## Quiz

**`POST /quiz/generate`**
Request: `{ "scope": "all" | "recent", "count": 10 }`
Response: `{ "quizId": "...", "questions": [{ "index": 0, "questionText": "...", "options": ["a","b","c","d"] }] }`
*(note: `correctIndex`/`explanation` are withheld until answered — see below)*

**`POST /quiz/:id/answer`**
Request: `{ "questionIndex": 0, "selectedIndex": 2 }`
Response: `{ "correct": false, "correctIndex": 1, "explanation": "..." }`

**`GET /quiz/:id/result`**
Response: `{ "quizId": "...", "score": 7, "total": 10, "completedAt": "...", "answers": [{ "questionIndex": 0, "selectedIndex": 1, "correct": true }] }`

**`GET /quiz/history`**
Query: `?page=1&limit=10`
Response: `{ "items": [{ "quizId": "...", "score": 7, "total": 10, "scope": "all", "completedAt": "..." }], "total": 1, "page": 1, "limit": 10, "totalPages": 1 }`

## Chat

**`POST /chat/message`**
Request: `{ "sessionId"?: "...", "message": "How do I use 'scale' in a sentence?" }`
Response: `{ "sessionId": "...", "reply": "..." }`

**`GET /chat/sessions`**
Query: `?page=1&limit=10`
Response: `{ "items": [{ "id": "...", "title": "How do I use 'scale'...", "updatedAt": "...", "messageCount": 4 }], "total": 1, "page": 1, "limit": 10, "totalPages": 1 }`

**`GET /chat/sessions/:id`**
Response: `{ "id": "...", "title": "How do I use 'scale'...", "messages": [{ "role": "user", "content": "...", "createdAt": "..." }, { "role": "assistant", "content": "...", "createdAt": "..." }], "createdAt": "...", "updatedAt": "..." }`

**`DELETE /chat/sessions/:id`**
Response: `{ "success": true }`

**`GET /chat/suggested-words`**
Response: `{ "words": ["scale", "ubiquitous", "resilient", "pragmatic", "leverage"] }`

## Writing Review

**`POST /writing/review`**
Request:
```json
{
  "text": "I have went to school yesterday because the weather was very sunny."
}
```
Response:
```json
{
  "_id": "672370000000000000000001",
  "originalText": "I have went to school yesterday because the weather was very sunny.",
  "wordCount": 11,
  "feedback": "Overall, the sentence clearly conveys your action and reasoning. However, there is a common verb tense error in the main clause.",
  "suggestions": [
    "Use 'went' without 'have' for past events completed yesterday: 'I went to school yesterday because the weather was very sunny.'"
  ],
  "aiModel": "gemini-flash-lite-latest",
  "createdAt": "2026-10-31T16:00:00.000Z"
}
```

**`GET /writing/history?page=1&limit=10`**
Response:
```json
{
  "items": [
    {
      "_id": "672370000000000000000001",
      "originalText": "I have went to school yesterday because the weather was very sunny.",
      "wordCount": 11,
      "suggestionsCount": 1,
      "createdAt": "2026-10-31T16:00:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 10,
  "totalPages": 1
}
```

**`GET /writing/history/:id`**
Response:
```json
{
  "_id": "672370000000000000000001",
  "originalText": "I have went to school yesterday because the weather was very sunny.",
  "wordCount": 11,
  "feedback": "Overall, the sentence clearly conveys your action and reasoning...",
  "suggestions": [
    "Use 'went' without 'have' for past events completed yesterday: 'I went to school yesterday because the weather was very sunny.'"
  ],
  "aiModel": "gemini-flash-lite-latest",
  "createdAt": "2026-10-31T16:00:00.000Z"
}
```

**`DELETE /writing/history/:id`**
Response:
```json
{
  "success": true
}
```

**`GET /writing/suggested-words`**
Response:
```json
{
  "words": ["resilient", "ubiquitous", "scale", "leverage", "pragmatic"]
}
```

## Dashboard

**`GET /dashboard/stats`**
Response:
```json
{
  "dueCount": 12,
  "totalSaved": 240,
  "totalReviewed": 180,
  "todayReviewedCount": 5,
  "dailyReviewGoal": 20,
  "streakDays": 3,
  "recentQuizzes": [
    {
      "quizId": "...",
      "score": 8,
      "total": 10,
      "completedAt": "2026-10-31T14:00:00.000Z"
    }
  ],
  "recentActivity": [
    {
      "id": "...",
      "type": "saved",
      "title": "Saved 'scale'",
      "description": "to increase in size...",
      "timestamp": "2026-10-31T14:30:00.000Z"
    }
  ],
  "weeklyProgress": [
    {
      "date": "2026-10-31",
      "savedCount": 2,
      "reviewedCount": 5,
      "quizCount": 1
    }
  ]
}
```

## Video & Transcripts (Phase 2)

**`POST /video/transcript`** — fetch or retrieve cached subtitles (with optional Vietnamese translation) for media URL
Request: `{ "videoUrl": "https://www.youtube.com/watch?v=...", "language"?: "en", "translationLanguage"?: "vi" | null }` *(defaults to `"vi"` when omitted; pass `null` or `"none"` to skip translation)*
Response: `{ "videoId": "...", "provider": "youtube", "videoTitle": "...", "durationSeconds": 300, "translationLanguage": "vi", "segments": [{ "index": 0, "startSeconds": 1.2, "endSeconds": 4.5, "text": "...", "translation": "..." | null }] }`
*(note: `VideoService` populates `segments[].translation` server-side from YouTube `tlang` aligned caption tracks and caches results in `videoTranscripts`; `translation` is `null` if unavailable for the video)*

## Dictation (Phase 2)

**`POST /dictation/sessions`** — record completed or progressive dictation session
Request: `{ "videoId": "...", "completedSegments": 12, "totalSegments": 15, "accuracyScore": 92, "timeSpentSeconds": 180, "mistakesCount": 4 }`
Response: `{ "sessionId": "...", "accuracyScore": 92, "recordedAt": "..." }`

## Shadowing & Speech Evaluation (Phase 2)

**`POST /shadowing/evaluate`** — evaluate speech utterance against target sentence cue
Request: `{ "targetText": "The startup needs to scale its infrastructure.", "userAudioBase64"?: "data:audio/webm;base64,...", "userTranscript"?: "The startup need to scale it infrastructure.", "videoId"?: "...", "segmentIndex"?: 0 }` (supports audio payload up to `5mb` JSON limit; `userAudioBase64` is forwarded to `AiModule` multimodal evaluation when provided)
Response: `{ "overallScore": 82, "transcribedText": "...", "wordsEvaluation": [{ "word": "The", "status": "correct", "phonemeFeedback": null }, { "word": "needs", "status": "minor_error", "phonemeFeedback": "Missing final /z/ sound" }], "generalTips": "Pay attention to third-person singular 'needs'." }`

## Scenario Conversation & Speaking Sessions (Phase 3)

**`POST /voice/start`** — initiate daily conversation session with active vocabulary injection
Request: `{ "scenarioPreset"?: "coffee_shop" | "hotel_travel" | "casual_chat" | "job_interview", "topic"?: "Ordering at a cafe", "proficiencyLevel"?: "a1_a2" | "b1_c1", "targetWordsCount"?: 5 }`
Response: `{ "sessionId": "...", "scenario": "Coffee Shop & Cafe Orders", "targetVocabulary": [{ "id": "...", "lemma": "scale", "meaning": "expand in size" }], "initialGreeting": "Hi there! Welcome to the cafe. What can I get started for you today?", "initialGreetingTranslation": "Chào bạn! Chào mừng đến quán cà phê. Tôi có thể chuẩn bị món gì cho bạn hôm nay?", "quickReplies": ["I would like an iced latte, please."] }`

**`POST /voice/turn`** — process speech/text turn and retrieve AI conversational response
Request: `{ "sessionId": "...", "userTranscript": "I'd like an iced latte, and can you scale up the cup size?", "userAudioBase64"?: "..." }`
Response: `{ "assistantText": "Sure thing! A large iced latte coming right up. Anything else for you?", "vietnameseTranslation": "Chắc chắn rồi! Một ly latte đá cỡ lớn có ngay đây. Bạn cần gì thêm không?", "detectedTargetWords": ["scale"], "phrasingFeedback": null, "targetWordsRemaining": [], "quickReplies": ["Thank you, that's all!"] }`

**`POST /voice/end`** — finalize conversation session and return fluency summary
Request: `{ "sessionId": "..." }`
Response: `{ "sessionId": "...", "durationSeconds": 185, "spokenMetrics": { "totalWordsSpoken": 140, "speakingPaceWpm": 115, "fillerWordsCount": 3, "activationRate": 100, "conversationFluencyScore": 85 }, "dialogueSummary": "Great casual interaction at the coffee shop.", "naturalPhrasingTips": ["Instead of 'scale up the cup size', you can naturally say 'make it a large'."], "vocabularyMastered": ["scale"] }`

**`GET /voice/sessions`** — list user's paginated voice conversation sessions
Query: `?page=1&limit=10`
Response: `{ "items": [{ "id": "...", "scenarioPreset": "coffee_shop", "topic": "Coffee Shop & Cafe Orders", "durationSeconds": 185, "status": "completed", "spokenMetrics": { "totalWordsSpoken": 140, "speakingPaceWpm": 115, "fillerWordsCount": 3, "activationRate": 100, "conversationFluencyScore": 85 }, "dialogueSummary": "...", "turnsCount": 6, "createdAt": "...", "updatedAt": "..." }], "total": 1, "page": 1, "limit": 10, "totalPages": 1 }`

**`GET /voice/sessions/:id`** — retrieve full transcript, metrics, and summary for a voice session
Response: `{ "id": "...", "scenarioPreset": "coffee_shop", "topic": "Coffee Shop & Cafe Orders", "durationSeconds": 185, "targetVocabulary": [{ "id": "...", "lemma": "scale", "meaning": "expand in size" }], "dialogueHistory": [{ "role": "assistant", "text": "...", "timestamp": "...", "detectedTargetWords": [], "phrasingFeedback": null, "vietnameseTranslation": "...", "quickReplies": [] }], "spokenMetrics": { "totalWordsSpoken": 140, "speakingPaceWpm": 115, "fillerWordsCount": 3, "activationRate": 100, "conversationFluencyScore": 85 }, "dialogueSummary": "...", "naturalPhrasingTips": ["..."], "status": "completed", "createdAt": "...", "updatedAt": "..." }`

**`DELETE /voice/sessions/:id`** — soft delete a voice session
Response: `{ "success": true }`

## Article & Story Reader (Phase 3)

**`POST /reader/parse`** — parse raw text, article, or document into structured reader view
Request: `{ "title"?: "The Future of Remote Work", "text": "...", "sourceUrl"?: "https://medium.com/..." }`
Response: `{ "articleId": "...", "title": "The Future of Remote Work", "totalWordCount": 850, "paragraphs": [{ "sentences": [{ "text": "...", "tokens": ["..."] }] }], "discoveredVocabulary": [{ "lemma": "ubiquitous", "contextSentence": "Remote collaboration tools have become ubiquitous in modern workflows.", "suggestedMeaning": "present or found everywhere" }] }`

**`GET /reader/articles`** — list user's saved reading articles
Query: `?page=1&limit=10`
Response: `{ "items": [{ "id": "...", "title": "The Future of Remote Work", "totalWordCount": 850, "extractedLemmasCount": 4, "createdAt": "...", "updatedAt": "..." }], "total": 1, "page": 1, "limit": 10, "totalPages": 1 }`

**`GET /reader/articles/:id`** — retrieve saved article with structured paragraphs and discovered vocabulary
Response: `{ "id": "...", "title": "The Future of Remote Work", "content": "...", "sourceUrl": "...", "totalWordCount": 850, "paragraphs": [{ "sentences": [{ "text": "...", "tokens": ["..."] }] }], "discoveredVocabulary": [{ "lemma": "ubiquitous", "partOfSpeech": "adjective", "contextSentence": "...", "definition": "...", "isSaved": false }] }`

**`DELETE /reader/articles/:id`** — soft delete a saved article
Response: `{ "success": true }`

**`POST /reader/batch-save`** — commit selected words from reader into 3-layer vocabulary bank
Request: `{ "articleId": "...", "items": [{ "lemma": "ubiquitous", "meaning": "present or found everywhere", "contextSentence": "Remote collaboration tools have become ubiquitous..." }] }`
Response: `{ "savedCount": 1, "occurrences": [{ "id": "...", "lemma": "ubiquitous" }] }`

## 3D Spatial Preposition & Action Sandbox (Phase 3)

**`GET /spatial/scenarios`** (Bearer token required)
Returns the curated spatial preposition catalog (7 core movement scenarios and interactive visual quizzes).

Response:
```json
{
  "scenarios": [
    {
      "id": "walk-along",
      "targetLemma": "walk along",
      "preposition": "along",
      "verb": "walk",
      "title": "Walk along the road / riverbank",
      "description": "Moving in a constant direction parallel to a line or long boundary.",
      "props": ["road", "pavement", "trees"],
      "cameraPreset": {
        "position": [0, 5, 10],
        "target": [0, 0, 0]
      },
      "spatialVectors": {
        "start": [-6, 0, 0],
        "end": [6, 0, 0],
        "trajectory": "linear_x"
      },
      "quiz": {
        "question": "Which preposition describes moving alongside the pathway from start to finish?",
        "options": ["along", "across", "through", "under"],
        "correctAnswer": "along",
        "explanation": "'Along' is used for movement following the length or continuous line of a road, river, or wall."
      }
    }
  ]
}
```

**`GET /spatial/scenarios/:id`** (Bearer token required)
Returns a single curated spatial preposition scenario matching `:id` (same object shape as an entry in `scenarios[]`), or `404 NOT_FOUND` if the scenario ID does not exist.

## Error Codes (non-exhaustive, extend as needed)

| Code | Meaning |
|---|---|
| `VALIDATION_ERROR` | Request body failed DTO validation |
| `UNAUTHORIZED` | Missing/invalid/expired token |
| `FORBIDDEN` | Access denied: user does not have access to this resource |
| `NOT_FOUND` | Resource doesn't exist or doesn't belong to user |
| `RATE_LIMITED` | Throttle limit hit (see `ARCHITECTURE.md` §7) |
| `AI_PROVIDER_ERROR` | Gemini call failed or returned unusable content |

