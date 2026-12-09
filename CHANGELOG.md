# Changelog

## v1.1-dev

- Added per-mode context policies and mode-specific prompts: roleplay injects fewer real-world memories, task mode injects more knowledge and requires confirmation, conversation stays natural.
- Added scene templates (daily companionship, story, treehole, collaboration) to quickly set up a roleplay scene.
- Added conversation search across titles and message content.
- Moved character card schema and migration into the shared module for future web/mobile reuse.
- Added a context budget that estimates tokens and trims conversation history to the active model's context window, keeping the most recent messages and reserving room for replies.

## v1.0-beta

- Added Windows NSIS installer packaging via electron-builder (`npm run package:win`); code signing is skipped until a certificate is configured.
- Added a fixed reliability evaluation suite covering workspace escape attempts, write-confirmation denial, roleplay tool isolation, cancellation, and external tool authorization.
- Added an in-app diagnostics page showing runtime version, Ollama status, active model, workspace and database paths, and asset counts.
- Added a support bundle export that includes diagnostics, recent task failures, and non-secret model profile metadata.

## v1.0-alpha

- Added import conflict strategies: merge, skip existing, and duplicate as new assets.
- Added character creation templates for companion, task assistant, story, and world-dweller roles.
- Added a structured import report showing imported, skipped, and warning details.
- Added scene checkpoint restore so saved checkpoints preserve full fictional state.
- Added native file pickers for character card, world book, and data import/export.
- Added a model capability badge in the chat header showing tool support and roleplay suitability.
- Added a dedicated character/worldbook asset editor with card library, world book management, and keyword entry editing.
- Added character-to-worldbook binding and independent worldbook JSON import/export with validation.
- Added named scene branches with restore and delete actions for fictional roleplay state.
- Added portable character card v2 import/export and safe migration of unversioned cards.
- Added v0.9 conversation title, pinning, model capability, and portable data migration foundations.

## v0.8

- Added companion state, roleplay/task/conversation modes, scene checkpoints, themes, and local Ollama auto-start.

## v0.7

- Added isolated local Plugin SDK with manifest validation and per-tool authorization.

## v0.6

- Added controlled local stdio MCP client support.

## v0.5

- Added local text knowledge base with source-aware retrieval.

## v0.4

- Added controllable local memory, user profile, and conversation summaries.

## v0.3

- Added persistent task runtime, audit timeline, cancellation, timeouts, and safe rerun.

## v0.2

- Added Electron desktop UI, model profiles, conversation management, and local usage tracking.

## v0.1

- Added initial terminal agent, character card, SQLite storage, and workspace tools.
