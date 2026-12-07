# Toolbar Guide

Type: guide
Status: complete
Last verified: 2026-12-01 at `531386f`

This document explains the left-hand toolbar, the controls it exposes, and the memory features it enables. It assumes a local, single-user setup.

## Left Toolbar Overview

The toolbar sits beside the chat area. On narrow screens it becomes a compact row without the **Patient Case** and **Profile** sections.

### Controls

- **Mode Selector**
  - **Auto**: Let domain/context detection pick the mode.
  - **Clinical Consult**, **Treatment Decision**, **Surgical Planning**, **Complications & Risk**, **Imaging Dx**, **Rehab / RTP**, **Evidence Brief**: Force that mode.

- **Patient Case** (wide screens)
  - Lists up to 50 cases. **Manage Cases** opens the case pages.
  - With a case selected, its title, status, demographics, chief complaint, history, medications, allergies, tags and last 10 timeline events are sent in a delimited context message in front of your question (not in the system prompt), and the conversation is linked to the case.

- **Analytics Link**
  - Opens the analytics page.

- **Tools Toggle**
  - Off by default. The value is sent with each message and gates tools ([`api/llm/route.ts`](../app/api/llm/route.ts), R02-M3): with it off, no tools are offered or run. With it on, tools run only if the strategy also allows them and `ENABLE_GENERIC_TOOLS` is on. A tool the model names but was not offered is refused.

- **Research Toggle**
  - Off by default. When on, the message is cut down to at most 8 medical terms (R1-51). Only those terms can be sent to PubMed (NCBI), never the message. Cochrane results are searched through the same service.
  - Nothing is sent until you approve. The first time, the reply says Research mode did not search remotely, lists the terms it would send, and offers **Allow for this session**. The approval lasts for the browser session. Until then, and whenever the term check cannot run or finds no terms, the search uses local evidence only.
  - When terms were sent, the reply lists them.
  - Up to 6 evidence records are sent in the context message in front of your question.
  - Case details are not part of the search term.
  - After one search, later searches can be limited to newer publication dates and return little or nothing ([REVIEW_02 H3](../audits/REVIEW_02.md#r02-h3--research-mode-sends-raw-messages-to-pubmed-and-a-date-cursor-starves-later-searches)). This part is still open.

- **Memory Toggle (Consent)**
  - Off by default; the saved choice is loaded when the page opens.
  - On: retrieved memory is added to prompts, the profile can be used, and conversation summaries can be generated.
  - Off: no memory is retrieved, and **the stored profile is deleted at once**. Its embedding is deleted too; if that fails, the removal is queued and retried (R1-11).
  - Off does **not** stop messages being saved and embedded, and does not delete them ([REVIEW_02 H2](../audits/REVIEW_02.md#r02-h2--the-memory-toggle-doesnt-control-what-is-stored-and-theres-no-way-to-delete-data)).

- **Memory Runtime**
  - **Hybrid**: combine semantic search with full-text search. Off by default.
  - **Chunking**: split long messages into code and prose chunks for retrieval. Off by default.
  - **Token Budget**: maximum memory context sent in the context message. Default 1000. Choices: 600–2200 (600–1500 on narrow screens).
  - **Summary Frequency**: summarize a conversation after every N assistant messages. Default 5. Choices: disabled, or 3–20 (3, 5 or 10 on narrow screens). Summaries also need Memory on.
  - Changes are saved in SQLite. The toolbar's values are also sent with every message and apply to the whole server.

- **Voice Toggle**
  - Replaces the text box with the voice panel (speech-to-text and text-to-speech).

- **Mic Sensitivity**
  - 0.5x to 2.0x, default 1.0x. Lower blocks room noise; higher catches quieter speech.

- **Profile** (wide screens; available only with Memory on)
  - Fields: Clinical Focus, Research Focus, Preferred Evidence, Data Sources and notes.
  - Save stores the profile. The trash button clears it after a confirmation.

There are no model or strategy selectors. Every message goes through the combined workflow strategy, which chooses the models.

The note "Summaries auto-save every 5 messages" at the bottom of the toolbar is fixed text; it does not follow the Summary Frequency setting or the Memory toggle.

## Memory Features (Detailed)

Memory is split into two layers:

1. **Conversation Memory** (always stored)
2. **Profile Memory** (explicit consent only)

### 1) Conversation Memory

Conversation memory stores chat history and embeddings for retrieval:

- Stored in SQLite (messages, conversations).
- Embedded in Chroma for semantic search.
- Retrieval is limited to one owner's conversations (R1-06). A patient's chat searches only that patient's conversations. A chat with no patient searches only the conversations that have no patient. There is no search across everything.
- Each patient has a separate chat, and the chat for no patient is separate again (R1-07). Selecting a patient loads their most recent saved chat (R1-10); restored answers have no vote buttons.
- Used to augment prompts with relevant context blocks, only while Memory is on.

**Key behavior:**
- Message embeddings are added asynchronously after saving messages.
- Memory context is sent in a delimited context message in front of the newest question, not in the system prompt (domain prompts are preserved). The message is marked as background, not instructions, and text inside it cannot close its own block.
- Every reply, including a combined workflow reply and an error reply, carries the conversation ID (R1-08), so a follow-up and a retry stay in one conversation. A request whose patient and conversation do not match is refused (R1-04). See [REVIEW_02 C2](../audits/REVIEW_02.md#r02-c2--workflow-replies-drop-conversationid-so-memory-searches-every-conversation).

### 2) Profile Memory (Consent-Gated)

Profile memory is a single, local record of long-term preferences and context. It does **not** auto-update. It is only used if you explicitly consent.

**Consent rules:**
- Consent is stored in SQLite preferences (`memory_profile_consent`).
- **If consent is OFF:** profile is not retrieved or used.
- **If consent is turned OFF:** profile data and its embeddings are deleted.

**Why this matters:**
- Keeps long-term personalization strictly opt-in.
- Prevents unexpected cross-session personalization.

### Conversation Summaries

Conversation summaries are designed for hierarchical memory:

- Generated only with Memory on, every N assistant messages in one conversation.
- Stored in `conversation_summaries`.
- Kept in sync with `conversations.summary`.
- Embedded into Chroma under `content_type = conversation_summary`.
- Retrieved alongside messages to provide distilled context.

**Summary embedding helps:**
- Reduce token noise.
- Improve relevance when long chats become dense.

## Data Storage (Local)

**SQLite tables used by memory:**
- `conversations` (includes `summary`)
- `messages`
- `message_chunks`
- `conversation_summaries`
- `user_profile`
- `user_preferences`

**Chroma embeddings:**
- `content_type = message`
- `content_type = message_chunk`
- `content_type = conversation_summary`
- `content_type = user_profile`

## Privacy & Security Notes

- Memory data is stored on this machine, and the profile is not sent anywhere else.
- Research mode sends at most 8 medical terms from the message to PubMed, and only after you approve (see Research Toggle). The "Offline" label under the chat stays on while it does.
- Profile memory requires explicit consent.
- Consent can be revoked any time; the profile is wiped immediately.
- Conversation memory is limited to one owner: text from one patient's chats is not added to another patient's prompt. It is not limited to one chat: a patient's earlier chats can be added to that patient's prompt, and chats with no patient can be added to each other's.
- The interface has no way to delete a single conversation. Deleting a patient on the case page, after a confirmation that shows what will go, deletes their chats with them (R1-38).
- The app has no authentication; see the network exposure note in [`SETUP.md`](SETUP.md#7-start-chromadb-vector-store).

## Implementation Notes

- Left toolbar lives in `components/LeftToolbar.tsx`.
- Consent API lives in `app/api/memory/consent/route.ts`.
- Runtime preferences API lives in `app/api/memory/preferences/route.ts`.
- Memory management in `app/lib/memory/index.ts`.
- RAG retrieval in `app/lib/memory/rag`.
- Database migrations in `app/lib/memory/migrations/`.
- Variables for the starting values are in [`CONFIGURATION.md`](CONFIGURATION.md#memory).
