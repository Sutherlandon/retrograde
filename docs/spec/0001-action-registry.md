# Action Registry

**Updated:** 2026-10-31 · **Branch:** `staging` (2.1.0)

Every action a user or agent can take in Retrograde, who may take it, what enforces that, and whether a test proves it. This is the canonical inventory — if an action exists in the product, it has a row here.

IDs are stable. Tests and the entitlement layer reference them (`BRD-003`, `API-004`).

---

## The tier model

Three tiers. A tier is what an **account** is entitled to; a board inherits the tier of the crew that holds it.

| Tier               | Who              | Boards live on            | Entitles                                                                                             |
| ------------------ | ---------------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| **1 · Anonymous**  | no account       | no crew (`team_id IS NULL`) | Creating and using boards. No controls, no owner, everyone is a facilitator. 30-day TTL (ADR-0005). |
| **2 · Registered** | free account     | the personal crew          | Permanent boards, the dashboard, the facilitator role, API keys for their own agents.                |
| **3 · Paid**       | subscriber       | named crews                | Named multi-member crews, crew action items, and members-only board access.                          |

The tier boundary in code is `teams.is_personal`. A personal crew is tier 2 and cannot be renamed, deleted, given human members, or restricted. A named crew is tier 3 and can do all four.

**On a self-hosted instance every account is tier 3** (`SELF_HOSTED=true`, ADR-0016). The entitlement seam returns true without reading billing state, so CREW-002 always allows and the ADR-0015 lapse freeze never applies. Billing and scheduled cleanup do not exist there: CREW-020, CREW-021, API-006 and API-007 return 404, and crewless boards are never archived (ADR-0020). The dashboard is home and the marketing site does not render (SITE-001, SITE-002, SITE-005, SITE-007; ADR-0017), and robots.txt disallows everything (SITE-008). There is no tier 1 there either: every page and API call needs a signed-in account, or an API key for the JSON API, so no guest user or anonymous board is ever created (ADR-0021).

Tier 1 is enforced by construction, not by convention. **A board is anonymous if and only if it has no owner row** (ADR-0022). A crewless board is created with no owner row and `open_facilitation = TRUE`, and the open-facilitation toggle is refused on any board without an owner. A crewless board *can* have an owner: every board created before 2.0 is crewless, and a registered owner's row on one is kept. Such a board is not anonymous, and its owner has full Crew Access. Moving a board, onto a crew or off one, never changes `open_facilitation`. A one-time gated reset (`db_init.ts` block 32, ADR-0009 pattern) removes anonymous and agent owner rows from crewless boards and opens facilitation on the ones left with no owner.

### Board access is a separate axis

Being tier 3 does not by itself close a board. **A board is members-only if and only if its crew has `restrict_board_access = true`** — a switch only named crews can flip (CREW-008). It is **on by default** for every named crew and forced off for personal crews (ADR-0010, `db_init.ts` block 31). A tier-3 crew that turns it off has boards as open as a tier-1 board. Throughout this document, "members-only board" means that switch is on; it is not a synonym for tier 3.

Two independent mechanisms enforce all of this, and the distinction matters for every row below:

- **`requireBoardAccess`** (`app/server/board_permissions.ts`) — *may you touch this board at all?* Allows unconditionally unless the board's crew is members-only, in which case it requires crew membership, board membership, or an API key belonging to that crew.
- **`requireFacilitator`** — *may you run the retro?* True for facilitators (including the owner of the board's crew, ADR-0027), and for everyone when `open_facilitation` is on.

Both resolve the caller the same way — API key, `agent_token`, or session (`getApiUser`) — so a request has one identity on both surfaces, and every write route checks board access before facilitation (ADR-0027 §3). The JSON API uses the same two checks through `api_board_guard.ts`.

Tier 1's openness is deliberate. An anonymous creator returning later is indistinguishable from any other visitor, so ownership cannot be re-established and pretending otherwise would only create a lock nobody holds the key to.

Agents are actors, not a separate tier. An API key is scoped to a crew and carries that crew's tier (ADR-0008).

### The conversion path

The tiers are shaped by one acquisition loop, and the boundaries sit where they do because of it:

1. An agent discovers Retrograde and creates a board with **no authentication** (API-002). The board is crewless, has **no owner**, and holds a 30-day TTL. The agent keeps an `agent_token` for it.
2. The agent shows the board to a human.
3. The human signs up and **claims** it (BRD-020, DASH-016) — becoming its owner. The claim also moves the board into their **personal crew**, which makes it permanent: the 30-day TTL only touches crewless boards (ADR-0012). A personal crew is never members-only, so **the agent keeps working with the same token**. Nothing is handed over, nothing breaks, and the room keeps whatever facilitation it had.
4. The human buys a named crew and moves the board into it. Named crews are members-only by default (ADR-0010), so **now** the agent's anonymous token fails, and it needs a minted key belonging to that crew.

An API key is therefore not what lets an agent participate — it is what lets an agent participate *in a locked room*, plus what lets it create boards that live on the human's dashboard instead of expiring (API-001). That is why the first key is free at tier 2 and why the paywall lands at step 4: the human pays at the moment they ask for control, not at the moment they arrive.

The handoff at step 4 is real friction — the human mints a key and must get it to their agent. That is the cost of the boundary being where it is, and it is the right place to pay it.

### Facilitator is the primitive; owner is a kind of facilitator

**Every control on a board is designed for the facilitator role.** The owner is a facilitator who additionally holds lifecycle rights over the board as an object, and who cannot be demoted. Not the reverse — "owner" is never the reason someone may run a retro.

|                                                                                                         | Facilitator | Owner                | Crew owner (ADR-0027)                    |
| ------------------------------------------------------------------------------------------------------- | ----------- | -------------------- | ---------------------------------------- |
| Run the retro — timer, locks, settings, columns, attachments, action items, granting other facilitators | ✓           | ✓ (as a facilitator) | ✓ on every board on the crew             |
| Board lifecycle — delete, archive, duplicate, move to a crew                                            | —           | ✓                    | ✓ on every board on the crew             |
| Can be revoked                                                                                          | ✓           | —                    | — (the role comes from the crew, not a grant) |
| Can remove the owner                                                                                    | —           | —                    | —                                        |

This ordering is what makes all three tiers describable with one primitive. At tier 1 there is no meaningful owner at all, so a model rooted in ownership has nothing to say about an anonymous board; a model rooted in facilitation says "everyone is a facilitator" and the tier falls out.

This is ADR-0006's decision, not a new one: facilitators get "settings, locks, timer, attachments, title, action items, and managing other facilitators," and only board lifecycle and immunity-from-removal stay with the owner.

`userCanFacilitate` gets it right — it resolves `open_facilitation OR role IN ('owner','facilitator') OR` ownership of the board's crew, folding the owner into the facilitator set. That predicate is written once, in `app/server/board_permissions_sql.ts`, and every query that reports facilitation (`getBoardServer`'s `canFacilitate`, the action-item lists' `can_manage`) embeds it. So do `Column.tsx` and `AttachmentsList.tsx`, which gate on `canFacilitate`.

**The crew owner has full authority over every board on their crew** (ADR-0027), whoever owns it, human or agent: everything the owner can do, except remove the owner. It comes from their crew role, not a `board_members` row, so it holds on boards created before ADR-0027, follows a board that moves crews, and cannot be revoked from the Crew Access modal. A crewless board has no crew owner. The lifecycle predicate is `canManageBoardSql` in the same file.

On the dashboard, the lifecycle controls (`BoardActionsMenu`, bulk selection; DASH-006 – DASH-012) gate on the row's `can_manage`, never on `isOwner`.

## Status vocabulary

| Status         | Meaning                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified**   | Code path exists, guard is correct for its tier, a test covers it.                                                                                |
| **Unverified** | Code path exists and looks correct; no test proves it.                                                                                            |
| **Gap**        | Code path exists; the server does not enforce what the tier model says it should. The UI may hide the control, but the route accepts the request. |
| **Ungated**    | Code path exists and works; the tier model says it should cost money and nothing charges for it.                                                  |
| **Broken**     | Code path exists and cannot succeed.                                                                                                              |
| **Missing**    | Specified here as intended behavior; no code path exists yet.                                                                                     |

---

## SITE — public pages

| ID       | Action                                 | Who    | Code path                | Guard                       | Status     |
| -------- | -------------------------------------- | ------ | ------------------------ | --------------------------- | ---------- |
| SITE-001 | View homepage                          | Anyone | `routes/site/home.tsx`   | none needed; the `SiteLayout` loader redirects to `/app/dashboard` when `SELF_HOSTED=true` (ADR-0017) | Verified |
| SITE-002 | View about / contact / terms / privacy | Anyone | `routes/site/*.tsx`      | none needed; the `SiteLayout` loader redirects to `/app/dashboard` when `SELF_HOSTED=true` (ADR-0017) | Verified |
| SITE-003 | Create a board from the homepage       | Anyone | `home.tsx` action        | honeypot field only · records the visitor as `created_by` without an owner row, so the board stays ownerless · a board started from a board's invite records `invite_board_created` (BRD-022) · on a self-hosted instance the action redirects to `/app/dashboard` and creates nothing (ADR-0021) | Verified   |
| SITE-004 | Healthcheck                            | Anyone | `routes/healthcheck.tsx` | none needed                 | Verified |
| SITE-005 | Sitemap                                | Anyone | `routes/sitemap.ts`      | none needed; 404 when `SELF_HOSTED=true` (ADR-0017) | Verified |
| SITE-006 | Set light / dark / system theme        | Anyone | `hooks/useTheme.ts`      | client-only, `localStorage` | Verified |
| SITE-007 | View the link-preview card (`/og-card`) | Anyone | `routes/og-card.tsx`    | none needed; read-only, `noindex`, not in the sitemap; its loader redirects to `/app/dashboard` when `SELF_HOSTED=true` (ADR-0017) | Verified |
| SITE-008 | robots.txt                             | Anyone | `routes/robots.ts`       | none needed; read-only. On `retrograde.sh` it closes `/app/` (except the example board), `/board/`, `/api/` and `/auth/` and names the sitemap; on any other host — staging, previews, a self-hosted instance — it disallows everything | Verified |
| SITE-009 | View the hotkeys list                   | Signed in or guest | `AccountHub` → `HotkeysModal`, generated from `config/hotkeys.ts` | client-only, read-only | Verified |

Boards created via SITE-003 are tier 1 and crewless, so they are subject to the 30-day TTL (ADR-0005). A line under the board tells whoever can keep it (the guest who started it, a signed-in user while it is unclaimed, or its owner) the date it is kept until and how to keep it: log in and claim it (BRD-020), claim it, or move it to a crew.

## AUTH — identity

| ID       | Action                                                    | Who            | Code path                    | Guard       | Status   |
| -------- | --------------------------------------------------------- | -------------- | ---------------------------- | ----------- | -------- |
| AUTH-001 | Log in via OAuth                                          | Anyone         | `routes/auth/login.ts`       | —; a link from under a board (`ref=keep-notice` or `ref=claim-reminder`) records `keep_click` or `claim_reminder_click` in `events` first (BRD-021, ADR-0026) | Verified |
| AUTH-002 | OAuth callback; create/refresh user; ensure personal crew | Anyone         | `routes/auth/callback.ts`    | state param | Verified |
| AUTH-003 | Log out                                                   | Session holder | `routes/auth/logout.ts`      | —; redirects to `OAUTH_LOGOUT_REDIRECT_URL` (default `/`); the logout control is hidden when `HIDE_LOGOUT=true` (ADR-0017) | Verified |
| AUTH-005 | Sign in with a built-in account                           | Anyone with one | `routes/auth/sign-in.tsx`   | 404 unless a self-hosted instance keeps its own accounts (ADR-0029); scrypt; 5 wrong tries lock the account for 5 minutes; a temporary password only opens AUTH-006 | Verified |
| AUTH-006 | Choose a new password                                     | Built-in account | `routes/auth/change-password.tsx` | 404 as AUTH-005; the temporary password just used, or the current one asked for again; signs out the account's other sessions | Verified |
| AUTH-004 | Get an anonymous user record on first board visit         | Anyone         | `components/BoardLayout.tsx` | —; never on a self-hosted instance, which sends the visitor to sign in instead (ADR-0021) | Verified |

## BRD — board content

Participant-level actions. Open to anyone with the link, unless the board's crew is members-only — then to permitted actors only.

| ID      | Action                                   | Who                | Code path                                               | Guard                                            | Status     |
| ------- | ---------------------------------------- | ------------------ | ------------------------------------------------------- | ------------------------------------------------ | ---------- |
| BRD-001 | View a board                             | Anyone w/ access   | `routes/app/board.tsx`                                  | `requireBoardAccess` (login redirect)            | Verified |
| BRD-002 | Poll a board for updates | Anyone w/ access | `board.poll.ts` | `requireBoardAccess` · `getBoardSnapshot` (same read as API-003) | Verified |
| BRD-003 | Edit board title | Facilitator | `board.title.ts` · `BoardToolbar` | `requireBoardAccess` → `requireFacilitator` → `requireUnlocked(board)` · `BOARD_LIMITS.boardTitle` → 422 | Verified |
| BRD-004 | Add a note | Anyone w/ access | `board.notes.ts` PATCH | `requireBoardAccess` · `requireUnlocked(notes)` · `BOARD_LIMITS.noteText` → 422 | Verified |
| BRD-005 | Edit a note | Anyone w/ access | `board.notes.ts` PATCH | `requireBoardAccess` · `requireUnlocked(notes)` · `BOARD_LIMITS.noteText` → 422 | Verified |
| BRD-006 | Delete a note | Anyone w/ access | `board.notes.ts` DELETE | `requireBoardAccess` · `requireUnlocked(notes)` | Verified |
| BRD-007 | Move a note between columns | Anyone w/ access | `board.notes.ts` `intent=move` | `requireBoardAccess` · `requireUnlocked(notes)` | Verified |
| BRD-008 | Reorder notes within a column | Anyone w/ access | `board.notes.ts` `intent=reorder` | `requireBoardAccess` · `requireUnlocked(notes)` | Verified |
| BRD-009 | Like a note | Anyone w/ access | `board.notes.ts` `intent=like` | `requireBoardAccess` · `requireUnlocked(board)` | Verified |
| BRD-010 | Vote / unvote a note | Any caller w/ access | `board.notes.ts` `intent=vote` | `requireBoardAccess` · `requireUnlocked(board)` · 401 without a caller | Verified |
| BRD-011 | Edit a column title | Anyone w/ access | `board.columns.ts` PATCH · `Column.tsx` | `requireBoardAccess` · `requireUnlocked(notes)` · `BOARD_LIMITS.columnTitle` → 422 | Verified |
| BRD-012 | Add / edit / delete column prompt text | Facilitator | `board.columns.ts` `intent=updatePrompt` · `Column.tsx` | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)` · `BOARD_LIMITS.columnPrompt` → 422; UI gates on `canFacilitate` | Verified |
| BRD-013 | Delete a column | Facilitator | `board.columns.ts` DELETE · `Column.tsx` | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)`; UI gates on `canFacilitate` | Verified |
| BRD-014 | Check off an action item | Any caller w/ access | `board.action-items.ts` `intent=complete` | `requireBoardAccess` · 401 without a caller · `requireUnlocked(board)` | Verified |
| BRD-015 | View action items + progress             | Anyone w/ access   | `ActionItemsPanel` via `BoardDTO`                       | inherits BRD-001                                 | Verified   |
| BRD-016 | View votes remaining / status indicators | Anyone w/ access   | `BoardStatusBar`                                        | inherits BRD-001                                 | Verified   |
| BRD-017 | View read-only example boards            | Anyone             | `board.tsx` (`example-board*`)                          | short-circuits before the access check, after resolving the caller — so a self-hosted instance requires sign-in (ADR-0021) | Verified |
| BRD-018 | Follow a legacy `/board/:id` link        | Anyone             | `board.legacy.tsx`                                      | redirect only                                    | Verified |
| BRD-019 | List a board's attachments | Anyone w/ access | `board.attachments.ts` loader | `requireBoardAccess` | Verified |
| BRD-020 | Claim an unowned board from the board itself | Registered | `board.claim.ts` · `BoardToolbar` | `requireRegisteredUser`; succeeds only when no owner row exists; assigns the personal crew (ADR-0012); a successful claim records `board_claimed` | Verified |
| BRD-021 | See how long a crewless board is kept, and follow its Log in link to keep it | The guest who started it · a registered user while it is unclaimed · its owner | `GuestNotices.tsx` (`KeepNotice`, `guestFooterFor`) · `board.tsx` loader (`archiveDateFor`) · `auth/login.ts` | inherits BRD-001 · shown only to those viewers, only while the archive job will take the board (`auto_archive.ts`); its Log in link carries `ref=keep-notice`, which AUTH-001 records as `keep_click` | Verified |
| BRD-022 | Follow the invite to start your own board | A guest who did not start the board · a signed-out visitor on an example board | `GuestNotices.tsx` (`StartYourOwnBoard`) → `/?ref=board-invite&from=<board>` · `home.tsx` loader | inherits BRD-001 / BRD-017 · a plain link to the homepage form; the homepage records `invite_click` and carries the referral through the form, so SITE-003 records `invite_board_created`; never shown on a self-hosted instance, which has no guests | Verified |

Locks are enforced on the server with exactly the matrix the UI applies (documented above `requireUnlocked` in `board_permissions.ts`): `notesLocked` blocks BRD-004 – BRD-008 and BRD-011; `boardLocked` blocks those plus BRD-009, BRD-010, BRD-012, BRD-013, BRD-014, the timer, adding a column, the title, and action items. The JSON API matches, answered as `423 LOCKED` JSON: `notesLocked` blocks API-004, API-009, API-010 and API-012; `boardLocked` blocks those plus API-005, API-008, API-011, API-013 and API-014. Granting and revoking facilitators (API-016, API-017) is never locked, like DECK-020 and DECK-021. Facilitators do not bypass locks. `board.settings.ts` is never lock-gated, because it is how a board unlocks.

BRD-020 is the primary claim affordance: a button on the board itself, shown when the board has no owner. Claiming from the dashboard by pasting a link (DASH-016) is the fallback for someone who already left the board. A board created anonymously or through the API trial flow never has an owner row, so both succeed on it; a board on a crew always has one, so both refuse. Claiming assigns the claimer's personal crew, which makes the board permanent — the 30-day TTL only touches crewless boards. It deliberately leaves `open_facilitation` alone, so claiming a live retro does not take the Command Deck away from the room (ADR-0012).

## DECK — facilitation (the Command Deck)

Facilitators — granted, or the owner in their capacity as one, or the owner of the board's crew (ADR-0027), or everyone when `open_facilitation` is on. At tier 1 that is everyone, by design.

| ID       | Action                                          | Who                | Code path                                             | Guard                                       | Status     |
| -------- | ----------------------------------------------- | ------------------ | ----------------------------------------------------- | ------------------------------------------- | ---------- |
| DECK-001 | Open the Command Deck                           | Facilitator        | `Board.tsx` → `CommandDeck`                           | `canFacilitate` from `getBoardServer`       | Verified   |
| DECK-002 | Start a timer | Facilitator | `board.timer.ts` POST | `requireBoardAccess` → `requireFacilitator` → `requireUnlocked(board)` | Verified |
| DECK-003 | Stop a timer | Facilitator | `board.timer.ts` DELETE | `requireBoardAccess` → `requireFacilitator` → `requireUnlocked(board)` | Verified |
| DECK-004 | Adjust timer ±60s before start                  | Facilitator        | `CommandDeck`                                         | client-side                                 | Verified |
| DECK-005 | See the timer-end modal                         | Anyone w/ access   | `TimerEndModal`                                       | —                                           | Verified |
| DECK-006 | Add a column | Facilitator | `board.columns.ts` POST | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)` · `BOARD_LIMITS.columnTitle` → 422 | Verified |
| DECK-007 | Sort notes by score                             | Facilitator        | `CommandDeck` → note reorder                          | inherits BRD-008                            | Verified |
| DECK-008 | Enable / disable voting | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-009 | Set votes per person | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-010 | Set voting scope (board / column / note) | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-011 | Clear all votes and likes | Facilitator | `board.settings.ts` POST | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-012 | Toggle human attribution | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-013 | Toggle "Hide Others' Notes" | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-014 | Show / hide the action-items column | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-015 | Lock notes | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` (setting only) | Verified |
| DECK-016 | Lock the board | Facilitator | `board.settings.ts` PATCH | `requireBoardAccess` → `requireFacilitator` (setting only) | Verified |
| DECK-017 | Attach a link | Facilitator | `board.attachments.ts` POST | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-018 | Attach an image (max 5, compressed client-side) | Facilitator | `board.attachments.ts` POST | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-019 | Delete an attachment | Facilitator | `board.attachments.ts` DELETE · `AttachmentsList.tsx` | `requireBoardAccess` → `requireFacilitator`; UI gates on `canFacilitate` | Verified |
| DECK-020 | Grant a facilitator by username | Facilitator | `board.facilitators.ts` POST | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-021 | Revoke a facilitator (never the owner) | Facilitator | `board.facilitators.ts` DELETE | `requireBoardAccess` → `requireFacilitator` | Verified |
| DECK-022 | Toggle open facilitation | Facilitator | `board.facilitators.ts` PATCH | `requireBoardAccess` → `requireFacilitator`; refused on a board with no owner, which is always open | Verified |
| DECK-023 | Create an action item | Facilitator | `board.action-items.ts` POST | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)` · `BOARD_LIMITS.actionItemText` → 422 | Verified |
| DECK-024 | Edit an action item | Facilitator | `board.action-items.ts` `intent=text` | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)` · `BOARD_LIMITS.actionItemText` → 422 | Verified |
| DECK-025 | Delete an action item | Facilitator | `board.action-items.ts` DELETE | `requireBoardAccess` → `requireFacilitator` · `requireUnlocked(board)` | Verified |
| DECK-026 | Export board as CSV                             | Facilitator        | `CommandDeck` → `utils/exportBoard`                   | client-side                                 | Verified   |
| DECK-027 | Export board as Markdown                        | Facilitator        | `CommandDeck` → `utils/exportBoard`                   | client-side                                 | Verified   |
| DECK-028 | View note / contributor / voter counts          | Facilitator        | `CommandDeck`                                         | client-side                                 | Verified   |
| DECK-029 | Collapse / expand the deck                      | Facilitator        | `CommandDeck`                                         | client-side                                 | Verified   |

Note: When an owner duplicates the board, facilitator grants are copied.  When a non-owner dupliates the board, facilitator grants are **not** copied.

## DASH — dashboard

Registered users only; `AppLayout` requires a registered session, and every action re-checks.

| ID       | Action                                             | Who                       | Code path                       | Guard                                        | Status               |
| -------- | -------------------------------------------------- | ------------------------- | ------------------------------- | -------------------------------------------- | -------------------- |
| DASH-001 | View the dashboard                                 | Registered                | `dashboard.tsx` loader          | `requireRegisteredUser`                      | Verified             |
| DASH-002 | See own boards + crew-visible boards               | Registered                | `listVisibleBoards`             | SQL scoping                                  | Verified             |
| DASH-003 | Create a board (into selected crew, else personal) | Registered                | `dashboard.tsx` action          | `requireRegisteredUser` + `userIsTeamMember` | Verified             |
| DASH-004 | Filter boards by fuzzy text                        | Registered                | `dashboard.tsx`                 | client-side                                  | Verified |
| DASH-005 | Sort by updated / created / title, persisted       | Registered                | `SortBoardsBanner`              | client-side                                  | Verified             |
| DASH-006 | Duplicate a board | Board owner · crew owner (ADR-0027) | `board_actions.ts` `duplicate` · `BoardActionsMenu` | `canManageBoardSql` in the model; the copy lands on the original's crew if the caller is a member, else their personal crew — never crewless | Verified |
| DASH-007 | Delete a board | Board owner · crew owner (ADR-0027) | `board_actions.ts` `delete` · `BoardActionsMenu` | `canManageBoardSql` in the model; UI gates on the row's `can_manage` | Verified |
| DASH-008 | Archive a board | Board owner · crew owner (ADR-0027) | `board_actions.ts` `archive` · `BoardActionsMenu` | `canManageBoardSql` in the model; UI gates on the row's `can_manage` | Verified |
| DASH-009 | Unarchive a board | Board owner · crew owner (ADR-0027) | `board_actions.ts` `unarchive` · `BoardActionsMenu` | `canManageBoardSql` in the model; UI gates on the row's `can_manage` | Verified |
| DASH-010 | Move a board to a crew | (Board owner · crew owner) + member of the destination | `board_actions.ts` `moveBoard` · `BoardActionsMenu` | `canManageBoardSql` + membership in the `UPDATE` | Verified |
| DASH-011 | Bulk-move boards | (Board owner · crew owner) + member of the destination | `board_actions.ts` `bulkMove` | `canManageBoardSql` + membership in the `UPDATE`; selection gates on `can_manage` | Verified |
| DASH-012 | Bulk-delete boards | Board owner · crew owner | `board_actions.ts` `bulkDelete` | `canManageBoardSql` in the `SELECT`; selection gates on `can_manage` | Verified |
| DASH-013 | Filter to unassigned boards (`?team=unassigned`)   | Registered                | `dashboard.tsx` · `Sidebar`     | scoped to caller                             | Verified             |
| DASH-014 | View archived boards                               | Registered                | `dashboard.tsx`                 | scoped to caller                             | Verified             |
| DASH-015 | View open action items across own boards           | Registered                | `listOpenActionItemsForUser`    | scoped to caller                             | Verified             |
| DASH-016 | Claim an unowned board by pasting its link | Registered | `board.claim.ts` · `ClaimModal` | `requireRegisteredUser`; succeeds only when no owner row exists; assigns the personal crew (ADR-0012) | Verified |
| DASH-017 | Dismiss the welcome banner                         | Registered                | `WelcomeBanner`                 | client-side                                  | Verified |

## CREW — crews

Everyone gets a personal crew at signup (tier 2). **Creating a named crew is the paid line (tier 3)**, and everything a named crew unlocks — human members, renaming, deletion, members-only access — sits behind it.

| ID       | Action                                    | Tier | Who         | Code path                           | Guard                                | Status      |
| -------- | ----------------------------------------- | ---- | ----------- | ----------------------------------- | ------------------------------------ | ----------- |
| CREW-001 | List own crews                            | 2    | Registered  | `crews.tsx` loader                  | `requireRegisteredUser`              | Verified    |
| CREW-002 | **Create a named crew** | 3 | Paid | `crews.tsx` action | `accountCanCreateNamedCrew` → 403 unless `users.subscription_status = 'active'`, which only the signature-verified Stripe webhook writes (ADR-0013) · **always allowed on a self-hosted instance** (ADR-0016) | Verified |
| CREW-003 | View a crew page                          | 2    | Crew member | `crews.$id.tsx` loader              | `requireRegisteredUser` + `teamRole` | Verified    |
| CREW-004 | Rename a crew                             | 3    | Crew owner  | `crews.$id.tsx` `rename`            | owner + `!is_personal` · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-005 | Delete a crew                             | 3    | Crew owner  | `crews.$id.tsx` `deleteTeam`        | owner + `!is_personal` · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-006 | Add a member by username                  | 3    | Crew owner  | `crews.$id.tsx` `addMember`         | owner + `!is_personal` · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-007 | Remove a member                           | 3    | Crew owner  | `crews.$id.tsx` `removeMember`      | owner · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-008 | **Toggle members-only board access**      | 3    | Crew owner  | `crews.$id.tsx` `setRestrictAccess` | owner + `!is_personal` · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-009 | Mint the **first** API key (one AI crewmate) | 2 | Crew owner  | `crews.$id.tsx` `mintKey`           | owner (personal crews allowed) · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-019 | Mint **additional** API keys | 3 | Crew owner | `crews.$id.tsx` `mintKey` | `mintApiKey` refuses a second active key on a personal crew · **402 when the crew's owner lapses** (ADR-0015) | Verified |
| CREW-020 | Start a subscription (Stripe Checkout) | 2 | Registered | `billing.checkout.ts` | **404 on a self-hosted instance** (ADR-0016); `requireRegisteredUser`; redirects to `/app/crews` if already active; creates the Stripe customer on first use, and again if the stored one was deleted in Stripe; accepts promotion codes created in the Stripe Dashboard | Verified |
| CREW-021 | Manage billing (Stripe Billing Portal) | 3 | Subscriber | `billing.portal.ts` | **404 on a self-hosted instance** (ADR-0016); `requireRegisteredUser`; redirects to `/app/crews` if no Stripe customer | Verified |
| CREW-010 | List API keys                             | 2    | Crew member | `crews.$id.tsx` loader              | membership                           | Verified    |
| CREW-011 | Revoke an API key                         | 2    | Crew owner  | `crews.$id.tsx` `revokeKey`         | owner · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-012 | Create a board into the crew              | 2    | Crew member | `crews.$id.tsx` `createBoard`       | membership · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-013 | View crew boards                          | 2    | Crew member | `listVisibleBoards`                 | membership                           | Verified    |
| CREW-014 | Add a crew action item                    | 3    | Crew member | `crews.$id.tsx` `addItem`           | membership · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-015 | Toggle a crew action item                 | 3    | Crew member | `crews.$id.tsx` `toggleItem`        | membership                           | Verified    |
| CREW-016 | Edit a crew action item                   | 3    | Crew member | `crews.$id.tsx` `updateItem`        | membership · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-017 | Delete a crew action item                 | 3    | Crew member | `crews.$id.tsx` `deleteItem`        | membership · **402 when the crew's owner lapses** (ADR-0015) | Verified    |
| CREW-018 | See open items rolled up from crew boards | 3    | Crew member | `crews.$id.tsx` loader              | membership                           | Verified    |

Tier-2 rows describe the personal crew: every registered user gets one, it holds their boards, and it can mint **one** API key, since that is how a solo user brings an agent in. Tier-3 rows require a named crew, and CREW-002 is the only thing standing between a free user and one.

**One key free, additional keys paid**, applying ADR-0008's "API keys are AI crew members" consistently: a crew of one — you plus your agent — is tier 2, and a second member is tier 3 whether that member is human or AI. The cap is enforced in `mintApiKey`, so the API cannot bypass it.

Note what the cap does and does not do. It limits *fleet size*, not *volume* — a single free key can drive unlimited writes, and API-002 needs no key at all. Metering agent activity is a separate lever and neither exists today.

CREW-002 is therefore the single gate that has to hold for any of this to be sellable, and on the hosted service it holds: `accountCanCreateNamedCrew` reads `users.subscription_status`, and only the Stripe webhook (API-007) writes it. Subscribing (CREW-020) and managing billing (CREW-021) are Stripe-hosted pages the app redirects to; no card data or payment UI lives here (ADR-0013). CREW-014 – CREW-018 are marked tier 3 because a personal crew is single-member; the code does not block crew action items on a personal crew, it is simply a list of one.

Creating a crew is the gate; **staying subscribed is what keeps it working**. Every row above marked *402 when the crew's owner lapses* consults `crewIsEntitled(teamId)`, which reads the **crew owner's** `subscription_status` — not the acting user's, because members are often free accounts inside a paid owner's crew. Personal crews always pass. A lapse freezes new work and all management, revokes the crew's API keys, and leaves existing boards readable with `restrict_board_access` still enforced — a billing lapse must never widen access. CREW-015 (checking off an existing action item) stays open by design. See ADR-0015. A self-hosted instance never freezes: `crewIsEntitled` is always true there (ADR-0016).

## ADMIN

Two distinct admin kinds. Site admins come from the `SITE_ADMIN_IDS` env var, or `ADMIN_EMAIL` on a self-hosted instance (ADR-0029), and cannot be created or removed in the app. Granted admins live in `admin_users` and are what the UI manages.

| ID        | Action                   | Who                   | Code path             | Guard                       | Status   |
| --------- | ------------------------ | --------------------- | --------------------- | --------------------------- | -------- |
| ADMIN-001 | View the admin dashboard | Site or granted admin | `admin.dashboard.tsx` | env list + `isGrantedAdmin` | Verified |
| ADMIN-002 | View metrics             | Site or granted admin | `metrics_model.ts`    | inherits ADMIN-001          | Verified |
| ADMIN-003 | List granted admins      | Site admin            | `admin.admins.ts`     | `requireSiteAdmin`          | Verified |
| ADMIN-004 | Grant admin to a user    | Site admin            | `admin.admins.ts`     | `requireSiteAdmin`          | Verified |
| ADMIN-005 | Revoke a granted admin   | Site admin            | `admin.admins.ts`     | `requireSiteAdmin`          | Verified |
| ADMIN-006 | Add a built-in account   | Site admin            | `admin.accounts.ts`   | 404 unless the instance keeps its own accounts (ADR-0029); `requireSiteAdmin` | Verified |
| ADMIN-007 | Reset someone's password | Site admin            | `admin.accounts.ts`   | as ADMIN-006; never one's own | Verified |
| ADMIN-008 | Remove a built-in account | Site admin           | `admin.accounts.ts`   | as ADMIN-006; never the `ADMIN_EMAIL` account | Verified |

## API — agents

Authenticated by `Authorization: Bearer rk_live_*` (crew-scoped key) or, for legacy trial boards, the session-cookie `agent_token`.

| ID      | Action                                                                   | Who                      | Code path                        | Guard                  | Status   |
| ------- | ------------------------------------------------------------------------ | ------------------------ | -------------------------------- | ---------------------- | -------- |
| API-001 | Create a board with columns (authenticated → caller's crew; a registered cookie caller with no crew gets their personal crew) | API key or session | `api/boards.ts` POST | `getApiUser` · an `Authorization` header that doesn't resolve → 401, never the trial flow | Verified |
| API-002 | Create a trial board (unauthenticated → crewless, no owner, open facilitation; returns `agent_token`) | Anyone sending no `Authorization` header | `api/boards.ts` POST | none, by design · an `Authorization` header that doesn't resolve → 401 (#109) · **401 on a self-hosted instance** (ADR-0021) | Verified |
| API-003 | Read a board as JSON | Anyone w/ access | `api/board.ts` GET | `getBoardAccess` → 403 · `getBoardSnapshot` (same read as BRD-002: attachments, a run-out timer stopped) | Verified |
| API-004 | Bulk-add notes (≤200, ≤2000 chars) | Any actor w/ access | `api/board.notes.ts` POST | `getApiUser` · `getBoardAccess` → 403 · `lockReason(notes)` → 423 | Verified |
| API-005 | Bulk-add action items (≤100) | Facilitator | `api/board.action-items.ts` POST | `getBoardAccess` · `userCanFacilitate` · `lockReason(board)` → 423 | Verified |
| API-008 | Rename a board (≤200 chars) | Facilitator | `api/board.ts` PATCH | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · `requireApiUnlocked(board)` → 423 | Verified |
| API-009 | Edit a note's text and/or move it to another column (to the end) | Any actor w/ access | `api/board.notes.$noteId.ts` PATCH | `requireApiBoardAccess` → 403 · `requireApiUnlocked(notes)` → 423 · note and destination column must be on the board (404 / 400) | Verified |
| API-010 | Delete a note | Any actor w/ access | `api/board.notes.$noteId.ts` DELETE | `requireApiBoardAccess` → 403 · `requireApiUnlocked(notes)` → 423 · note must be on the board → 404 | Verified |
| API-011 | Add a column after the last one (returns its URL in `Location`) | Facilitator | `api/board.columns.ts` POST | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · `requireApiUnlocked(board)` → 423 | Verified |
| API-012 | Rename a column | Any actor w/ access | `api/board.columns.$columnId.ts` PATCH `title` | `requireApiBoardAccess` → 403 · `requireApiUnlocked(notes)` → 423 · column must be on the board → 404 | Verified |
| API-013 | Set or clear a column's prompt | Facilitator | `api/board.columns.$columnId.ts` PATCH `prompt` | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · `requireApiUnlocked(board)` → 423 · column must be on the board → 404 | Verified |
| API-014 | Delete a column and its notes | Facilitator | `api/board.columns.$columnId.ts` DELETE | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · `requireApiUnlocked(board)` → 423 · column must be on the board → 404 | Verified |
| API-015 | List a board's owner and facilitators | Facilitator | `api/board.facilitators.ts` GET | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 | Verified |
| API-016 | Grant a facilitator by username | Facilitator | `api/board.facilitators.ts` POST | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · no registered user by that name → 404 | Verified |
| API-017 | Revoke a facilitator (never the owner) | Facilitator | `api/board.facilitators.$userId.ts` DELETE | `requireApiBoardAccess` → 403 · `requireApiFacilitator` → 403 · no facilitator row for that user → 404 | Verified |
| API-006 | Auto-archive stale trial boards                                          | Cron                     | `api/cron.archive-stale.ts` GET (Vercel cron) or POST | **404 on a self-hosted instance** (ADR-0020); `CRON_SECRET` bearer, which Vercel sends automatically | Verified |
| API-007 | Receive a Stripe webhook (subscription lifecycle) | Stripe | `api/stripe.webhook.ts` POST | **404 on a self-hosted instance** (ADR-0016); signature verified against `STRIPE_WEBHOOK_SECRET` from the raw body; 400 otherwise; 200 for every verified event. A completed Checkout activates when `payment_status` is `paid` or `no_payment_required` (a 100%-off promotion code) | Verified |

**One rule set for people and agents** (ADR-0027 §3). A browser route and its API counterpart resolve the same caller, check board access before facilitation, apply the same locks and the same length limits (`app/config/board_limits.ts`: board title 200, column title 100, prompt 2000, note and action-item text 2000; the browser answers 422, the API 400), and write only to the board in the URL. The browser's poll (BRD-002) and the API's read (API-003) return the same snapshot.

API-008 – API-017 mirror their browser counterparts' rules (BRD-003, BRD-005 – BRD-007, BRD-011 – BRD-013, DECK-006, DECK-020, DECK-021) through `app/server/api_board_guard.ts`, which resolves the caller with `getApiUser` and checks board access before facilitation (GAP-008's rule), so a key from another crew gets `403` on a members-only board even when it has open facilitation. They answer with the board JSON, or `{ facilitators, openFacilitation }` for API-015 – API-017. An id from another board matches nothing: the model's writes are scoped to the board in the URL.

Agent-authored notes always carry attribution, regardless of the board's attribution setting (ADR-0002).

---

## Gaps

Where the code diverges from the model above. Each is a fact confirmed by reading the source on 2026-09-02, not an inference.


No open gaps as of 2026-10-21. GAP-009 (browser note and column writes matching by id alone, #120) closed with ADR-0027: every note and column write is scoped in SQL to the board in its URL. A divergence between this document and the code is recorded here first, with an ID, and closed from here.


## Untested paths

Every row in this document is **Verified**. Components with no dedicated test of their own: `Board`, `AttachmentModal`, `ClaimModal`, `AppLayout`, `ThemeToggle`; `board.poll.ts` is covered only through the permission matrix.

Every row marked **Verified** is named by at least one test, and `app/server/registry_linkage.test.ts` fails if that stops being true — or if a test names a row this file still marks Unverified. `app/server/permission_matrix.test.ts` asserts every server-enforced row × every actor × every board tier resolves to an explicit allow or deny; a missing cell is a failing test.
