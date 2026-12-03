# WhatsApp AI Conversation (debounce + memory + procedure knowledge)

Upgrade to the WhatsApp AI assistant that adds three things: **per-number chat
memory**, **rich procedure knowledge** (prices, FAQs, recovery, alternatives),
and a **debounce** that batches fragmented incoming messages into one coherent
reply. The conversational logic lives in a dedicated **true n8n sub-workflow**;
the original WhatsApp workflow just calls it.

Status: **live and working** (fragments assemble with newlines, memory persists,
knowledge answers are accurate). Remaining polish is in the TODO at the bottom.

## Why decouple incoming from outgoing

Patients in Jordan often message in fragments — `أهلين دكتور`, then `كيفكم`,
then the actual question, each as a separate WhatsApp message. Replying to each
fragment is incoherent. WhatsApp's Cloud API does **not** deliver inbound typing
indicators, so we can't literally wait for "stopped typing." Instead we
**debounce**: buffer fragments, wait for a quiet window, then answer the whole
assembled burst once.

## Architecture

```
Main workflow (Dads Clinic-WhatsApp AI Assistant, XlYzvScd6xm3xlBI)
  WhatsApp Trigger → … → Is Verification Code? ──false──▶ Call sub-workflow (fire-and-forget)
                                                            (Execute Sub-workflow node,
                                                             waitForSubWorkflow = false)

Sub-workflow (Dads Clinic-WhatsApp AI Conversation, 0qKnkvhnaVmohne7)
  Execute Workflow Trigger (inputs: phone, text, msg_id, name, quoted_id, forwarded)
   → Normalize Input
   → Append Fragment      (upsert into pending_chat_fragments, match on msg_id)
   → Wait 15s
   → Get Fragments        (all rows for this phone, ordered createdAt ASC)
   → Claim & Assemble     (winner-check; loser returns []; also emits per-fragment {wamid,text})
        ├─▶ Load History → Build Inbound Log → Log Inbound (→ Log Messages subflow, sync)
        │     → Load Knowledge → Build Prompt (synthesise view + resolve quoted_id/forwarded)
        │     → Clinic AI Assistant (Haiku, no parser) → Prepare Reply (defensive JSON parse)
        │     → Send WhatsApp Reply → Build Outbound Log → Log Outbound (→ Log Messages subflow)
        │     → Log to Telegram
        │     └▶ (Prepare Reply also) Switch Classification → Send to Doctor / Send to Assistant
        └─▶ Split Consumed Ids → Delete Fragment   (delete consumed rows by msg_id)

Reusable logger (Dads Clinic-Log Messages to History, 1wAcR92r1dWktqzH)
  Execute Workflow Trigger (inputs: phone, messages[JSON]) → Load History → Append & Trim(40) → Save History
```

The sub-workflow is a **real n8n sub-workflow** (Execute Workflow Trigger), not a
webhook. It's invoked **fire-and-forget** (`waitForSubWorkflow: false`) so the
parent returns immediately and the 15s `Wait` runs in the sub-workflow's own
top-level execution (where `Wait` resumes reliably). This was a deliberate choice
— see the "webhook vs true subflow" reasoning: a blocking Execute-Sub-workflow
call would hang the parent for 15s/message and Wait-resume is unreliable inside a
synchronous sub-execution; `waitForSubWorkflow: false` gives both fire-and-forget
*and* a reliable Wait.

## Debounce mechanics (last-writer-wins)

Each inbound fragment spawns one sub-workflow execution:

1. **Append Fragment** — `upsert` into `pending_chat_fragments` matching on
   `msg_id`. Upsert (not insert) makes it **idempotent**: a WhatsApp webhook
   redelivery (Cloud API is at-least-once) overwrites the same row instead of
   duplicating the fragment.
2. **Wait 15s.**
3. **Get Fragments** — read all rows for this phone (ordered by `createdAt`).
4. **Claim & Assemble** — the winner is the execution whose fragment is the
   **newest** row (`newest.msg_id === myMsgId`). The winner joins all fragment
   texts with `\n` and lists their `msg_id`s as `consumedMsgIds`. A **loser**
   (a newer fragment arrived during its wait) returns `[]` and does nothing — its
   text stays in the buffer and is folded into the eventual winner's reply.
5. **Delete on consume** — winner deletes exactly the rows it read
   (Split Consumed Ids → Delete Fragment by `msg_id`), so the buffer stays tiny.
   Losers delete nothing. Only the newest deletes → no lost fragments.

Net: a burst of fragments → one assembled reply. The buffer never grows (rows are
deleted on consume), so no scaling/retention concern for `pending_chat_fragments`.

### ⚠️ The `msg_id` gotcha (root cause of an early bug)

`msg_id` **must** be the real WhatsApp message id (`messages[0].id`), which is
unique per message. If it's ever wired to something constant-per-sender (e.g. the
contact **profile name**), every fragment collides on the same upsert row and the
winner-check (`newest.msg_id === myMsgId`) is always true — fragments overwrite
each other and get dropped. The parent's Execute-Sub-workflow field mapping had
`msg_id` and `name` swapped once; the correct mapping is:

- `phone`  = `{{ $('Extract Message').item.json.phone }}`
- `text`   = `{{ $('Extract Message').item.json.text }}`
- `msg_id` = `{{ $('WhatsApp Trigger').item.json.messages[0].id }}`  ← the message id
- `name`   = `{{ $('Extract Message').item.json.name }}`

## Memory (per phone) — granular canonical record

`chat_history` is the **canonical conversation record**: one row per phone, `history` =
a JSON array of **individual messages** (not assembled bursts), each
`{wamid, role, text, ts}`, trimmed to the **last 40** messages. This is the source of
truth that also powers reply-resolution (below).

- **Reading for the LLM:** `Build Prompt` loads the row and **synthesises** a clean view
  — it merges consecutive same-voice messages into `المريض:` / `المساعد:` turns and
  **strips wamids**. The model never sees wamids or the raw per-message granularity.
- **Writing:** all writes go through the reusable **`Log Messages to History`** subflow
  (`1wAcR92r1dWktqzH`) — load blob → append a batch → trim 40 → upsert. The AI subflow
  calls it twice per turn: **Log Inbound** (the user's fragments, role=user) right after
  `Load History` — so it's logged even if the reply later fails — and **Log Outbound**
  (the bot reply + its real send-response wamid, role=assistant) **after** a successful
  `Send`. The old inline `Prepare Reply`→`Save History` path is gone.
- `updatedAt` (system column) auto-bumps and drives the 90-day prune. Backward-compatible:
  old `{role,content}` entries without wamids still render (they just can't be reply-targets).

**Patient-initiated reset.** A `reset` intent lets patients clear their own history: messages
like `إلى اللقاء` / `أريد بدء محادثة جديدة` / `امسح المحادثة` classify as `reset`; `Prepare Reply`
overrides the reply with a fixed confirmation, and a `Log to Telegram → Is Reset? → Clear History`
tail deletes the whole `chat_history` row (placed after inbound+outbound logging so there's no
race; it wipes the goodbye turn too). Next message starts fresh (re-intro). Disclosed on the
**`/data`** page (`src/pages/data.md`, "حفظ البيانات وحذفها") as a data-control option — that's
the data-retention/deletion page, not the general `/privacy` policy. Also injected: current Amman
time (`nowAmman`) into the system prompt for "بعد كم دقيقة" answers.

## Replies & forwards (WhatsApp quote handling)

The WhatsApp webhook gives only `messages[0].context.id` (the **wamid** of the quoted
message) — **never the quoted text** — and there is no "fetch message by id" API. Because
a reply always targets a message *in this same conversation*, we resolve it from our own
canonical record instead of rebuilding a client:

- **Parent** extracts `quoted_id = messages[0].context?.id` and `forwarded =
  messages[0].context?.forwarded` and passes both to the AI subflow (via the
  `Call …AI Conversation` node's input mapping).
- **Build Prompt** looks up `quoted_id` among the loaded messages' wamids. On a hit it
  prepends a lead-in to the current user text — `[ردًّا على رسالة المساعد: «…»]` — so the
  model answers the quoted message in context (resolves both patient- and bot-authored
  quotes, since both voices are logged with wamids). Miss (older than the 40-msg window) →
  `[ردًّا على رسالة سابقة]`.
- **Forwards** are self-contained (the body is inline in the webhook); `forwarded=true`
  just prepends a `(رسالة محوّلة)` tag so the model knows it isn't the patient's own words.

**Canonical-record wiring — other senders.** Each outbound WhatsApp message from any workflow
should be logged so patients can reply to it. Pattern for a **template** sender: the body lives
in Meta, so the calling workflow reconstructs a human-readable text (template body with its
params substituted; non-text messages get a short Arabic description) and calls
`Log Messages to History` after a successful send, guarded on a returned wamid, keyed on the
send response's `contacts[0].wa_id`.
- ✅ **Send Reminders (`WiqM8fag3FvWvW6t`)** — done. Three `Build … Log` + `Log …` node pairs
  hang off `Send Notifications` (the `booking_reminder` template, real body rendered),
  `Send Location Message` (logged as "أرسلنا لكم موقع العيادة على خرائط جوجل."), and
  `Send Conferencing Link` (logged as "أرسلنا لكم رابط الدخول إلى موعد الاستشارة عن بُعد.").
  The 0.5-min `Wait` before the location/link branch naturally serialises the two log writes.
- ✅ **Cal.com Notifications (`n1xrgJXoX6d74bjo`)** — done. All 8 outbound messages logged via
  `Build … Log`→`Log …` pairs: clinic confirmation (`booking_clinic_completed`, sent via an
  **httpRequest** node for its location header), remote confirmation, cancellation by
  doctor/patient, reschedule by doctor/patient (from→to, `dts[1]/tss[1]`→`dts[0]/tss[0]`),
  meeting-started, and the standalone location pin (logged as a description). Date/time pulled
  from the `أضف معلوماتٍ إضافية` set node (`arabic_date_strings`, `time_strings`,
  `' timezone_string'` — **leading space** in that key).

**Template bodies:** fetch the real Arabic bodies from the Meta Graph API rather than guessing —
`GET /{WA_ACCOUNT_ID}/message_templates?fields=name,language,components` with a
`Bearer $WA_ACCESS_TOKEN` (both in the repo's `.envrc`; never print the token). The rendered
log text substitutes `{{1}}`/`{{2}}`/… and strips the `*bold*` markers. Only messages sent
**after** this wiring are logged, so replying to a confirmation received earlier still won't
resolve.

**Blob concurrency** (multiple workflows appending to one phone's blob can race and lose a
message) is **accepted for v1** given clinic volume.

## Output parsing (no structured parser)

The agent runs with `hasOutputParser: false`; it's instructed to emit
`{"intent","reply"}` JSON, and `Prepare Reply` parses **defensively** (first-`{` to
last-`}` slice → `JSON.parse`, falling back to `intent:'info'` + raw text). This replaced
the langchain structured output parser, whose "Model output doesn't fit required format"
throw would leave the patient with **no reply at all**.

## Procedure knowledge (auto-synced digest)

- **Endpoint:** `src/pages/whatsapp-context.md.ts` → `/whatsapp-context.md` — a
  condensed, metadata-focused digest of **all** procedures (facts, candidate,
  contraindications, emergency signs, alternatives, hand-authored FAQ), grouped by
  category, reusing `src/utils/procedure.ts` helpers. Deployed to production.
- **Refresh:** the `Dads Clinic-Refresh Knowledge` workflow pulls the endpoint
  daily and upserts it into the `clinic_knowledge` table (one row, `key=procedures`).
  `Build Prompt` injects that row's `content` into the system prompt. So updating a
  procedure on the site propagates to the bot within a day, no workflow edits.
- Verified accurate live: the bot quoted exact `cost`/recovery values from the
  procedure data (600 / 1000–1200 / 1200 JD for the fistula procedures, etc.).

## Inspecting live data (chat_history etc.) — SSH path

The n8n instance runs on **SQLite** at `/root/.n8n/database.sqlite` on the `n8n` LXC.
When the Jordan VPN is down, reach it by jumping through proxmox (SSH alias `n8n.proxmox`,
which `ProxyJump`s via `proxmox` → 92.65.183.123). DataTables are stored as
`data_table_user_<tableId>` tables:

- `chat_history` → `data_table_user_gsAdL9PoCUSCk2aG`
- `pending_chat_fragments` → `data_table_user_5S97YF2YvHeXqlfX`
- `clinic_knowledge` → `data_table_user_k1r4PvN2Yws3AfmO`

Read a phone's memory:
```bash
ssh n8n.proxmox 'sqlite3 /root/.n8n/database.sqlite \
  "SELECT phone, updatedAt, history FROM data_table_user_gsAdL9PoCUSCk2aG;"'
```
This is how the "conversation restarted" report was diagnosed: the row held the **full**
transcript correctly saved+loaded, proving memory works and the fault was the prompt
(re-intro + no topic continuity), not storage. `sqlite3` is installed on the host.

### ⚠️ Editing the **parent** workflow (webhook-triggered) — CLI + restart, not the MCP

The MCP `update_workflow` needs full SDK code, but `get_workflow_details` **strips
credential bindings** — so reconstructing the parent that way would silently drop the
WhatsApp/Telegram/Anthropic/httpBearer creds and break verification + media. For a
**surgical** parent edit, use the host n8n CLI, which preserves everything:
```bash
ssh n8n.proxmox 'n8n export:workflow --id=XlYzvScd6xm3xlBI --output=/tmp/p.json --pretty'
# edit /tmp/p.json (only the node you need)…
ssh n8n.proxmox 'n8n import:workflow --input=/tmp/p.json'
ssh n8n.proxmox 'n8n update:workflow --id=XlYzvScd6xm3xlBI --active=true'
ssh n8n.proxmox 'systemctl restart n8n'   # REQUIRED — CLI edits don't hot-reload
```
Gotchas learned the hard way: (1) `import:workflow` **deactivates** the workflow ("Remember
to activate later") — always re-`--active=true`; (2) CLI changes only take effect after
`systemctl restart n8n` (healthy again in ~6s); (3) use a **quoted** heredoc (`<<'PY'`) for
any Python edit or bash will command-substitute the `$('Node')` expressions inside n8n
expression strings. `/tmp/parent.json` from the export doubles as your rollback.

## n8n resources

**Workflows:**

| Workflow | ID | Purpose |
|----------|------|---------|
| Dads Clinic-WhatsApp AI Conversation | `0qKnkvhnaVmohne7` | The sub-workflow (debounce + memory + knowledge + reply/forward resolution + logging + routing) |
| Dads Clinic-Log Messages to History | `1wAcR92r1dWktqzH` | Reusable canonical logger — append a batch of `{wamid,role,text}` to a phone's blob, trim 40. Call after a successful send. |
| Dads Clinic-Refresh Knowledge | `M44hFxLWCaqrfWO8` | Daily: `/whatsapp-context.md` → upsert `clinic_knowledge` |
| Dads Clinic-Prune Chat History | `sR5IMxyWTvRWyODM` | Daily: delete `chat_history` rows untouched 90+ days |
| Dads Clinic-WhatsApp AI Assistant | `XlYzvScd6xm3xlBI` | Parent — calls the sub-workflow (now also passes `quoted_id`/`forwarded`) on the non-verification text path |

**DataTables** (project `EEkAWaSS5y3K8o82`):

| Table | ID | Columns (besides system id/createdAt/updatedAt) |
|-------|------|------|
| `pending_chat_fragments` | `5S97YF2YvHeXqlfX` | `phone`, `text`, `msg_id` |
| `chat_history` | `gsAdL9PoCUSCk2aG` | `phone`, `history` (JSON, last **40 individual messages** `{wamid,role,text,ts}`) |
| `clinic_knowledge` | `k1r4PvN2Yws3AfmO` | `key`, `content` |

> **Note:** `chat_history` was originally `CMhFxcd6i059Xx8w`; it was deleted by
> mistake and recreated as `gsAdL9PoCUSCk2aG`. The table IDs are **hardcoded** in
> every workflow's DataTable nodes — when a table is recreated, repoint **all** of
> them: `Load History` / `Save History` in the conversation + logger subflows, **and
> both** DataTable nodes (`Get All History` **and** `Delete Stale Row`) in
> `Prune Chat History`. The Prune workflow was missed at first and its 4 AM job errored
> for days ("Could not find the data table") — grep the n8n submodule (or live DB) for a
> recreated id to catch every reference. (Fixed 2026-07: both Prune nodes repointed to
> `gsAdL9PoCUSCk2aG`, and its `Delete Stale Row` filter — which had a `keyValue` with no
> `keyName` — now deletes by `phone`.)

**Decisions (locked with the user):** buffer store = n8n DataTable; debounce
window = 15s; chat-history retention = 90 days inactivity; knowledge = static
auto-synced digest; sub-workflow = true Execute-Workflow-Trigger, fire-and-forget.
Reply/forward infra (locked): **enriched blob** (no row-per-message table); canonical
record = all bot messages logged too (deferred wiring for other senders); logging via one
reusable subflow; **inbound logged always, outbound only after a successful send**; blob
write-race **accepted for v1**; history trim **40 messages**; pricing **may be quoted**.

## SDK note & where each workflow's source of truth lives

Two of the workflows were authored via the n8n MCP SDK and **have a checked-in SDK source**
(the canonical, hand-editable source of truth — edit it, then `update_workflow` + `publish`):

- `Dads Clinic-WhatsApp AI Conversation` → `context/whatsapp-ai-conversation.sdk.js`
- `Dads Clinic-Log Messages to History` → `context/log-messages-to-history.sdk.js`

The other workflows I wired into the logger — **`Send Reminders` and `Cal.com Notifications`**,
and the **parent** (`WhatsApp AI Assistant`) — have **no SDK source in this repo**. They're
credentialed, and `get_workflow_details` strips credentials, so they can't be safely
reconstructed via the MCP SDK. Their **source of truth is the n8n submodule backup** (exported
JSON under `n8n/workflows/`). To change them, use the CLI export→edit→import→restart path (see
the "Editing the parent" box above); the Python edit scripts used this session were one-offs
(not kept). MCP-authored workflows hot-reload on publish; CLI-edited ones need the restart.

Two SDK gotchas hit during authoring: the validator forbids real-code `.join()` etc. in node
config (put multiline `jsCode` in **backtick literals**, not `[...].join('\n')`), and
`description` on create/update is capped at 255 chars.

---

## Scope A3′ as built (18 Nov 2026) — the agent with tools, LIVE

**Live since 18 Nov 2026 14:31 UTC.** Parent `XlYzvScd6xm3xlBI` → `Dads Clinic-WhatsApp Agent Conversation`
(`7f9IjWJ6bgO6zMu0`) → `Dads Clinic-Agent Tools` (`VGArt722D0swZXh0`) → the booking engine `Dads Clinic-Booking Tools`
(`IE2DmTy16BoXemgy`, unchanged). Rollback: the parent's node *Call 'Dads Clinic-WhatsApp AI Conversation'* back to
`0qKnkvhnaVmohne7` (A2, still published), publish the parent (`scripts/agent/release.json`). Design and Orwa's
decisions: second brain, `context/orwatech/dad-clinic.md` § Scope A3′; thread `dad-clinic-bot.matter.md`.

- **Sources** (`scripts/agent/`, generated output in `context/agent/` — edit the sources, never the output):
  `step.js` — the tool logic, one pure function `step(ctx, state, R)` pasted into four Code nodes (Step 1–4) of the
  tools workflow, at most three engine calls per tool call; `build_prompt.js` and `compose.js` — the two Code nodes of
  the conversation; `build_agent.py` — the generator (`engine-staging`, `tools`, `conversation`, `--staging`); the
  conversation is derived by text surgery from the generated A2 source, so debounce, logging, sending and routing are
  the same nodes. `test_step.cjs` runs the tool logic against a fake calendar (`node test_step.cjs`).
- **Guards**: nothing changes in Cal.com except through `commit` (pending action in `meta:agent`, younger than 30 min,
  and a `confirm:yes` tap or a typed explicit yes in the last message). A `confirm:yes` / `confirm:no` tap never
  reaches the model: `Build Prompt` sets `direct`, `Is Confirm Tap?` routes to `Direct Tool` (commit / discard).
  `phone`, `user_text`, `button` are mapped from `Claim & Assemble` on every tool node. `Compose` drops any reply
  that contains tool markup and falls back to the bookings link.
- **Staging**: `Dads Clinic-WhatsApp Agent Conversation STAGING (silent)` (`8W7GYys0FPEaXBzu`, webhook-triggered, no
  sends), `Dads Clinic-Agent Tools STAGING` (`KtgpGseqjHK8fuVy`), `Dads Clinic-Booking Engine STAGING (no Cal.com
  writes)` (`Brl2h2GBSwNVe66V`: bookings live in a `meta:replay_bookings` entry of the test number's row; slots are
  read live). `python3 scripts/agent/chat.py <made-up number> '<text>' [--button <id>]` runs one turn and prints the
  reply, buttons and tools; `replay.py` reruns the two recorded stress tests (`recorded-turns.json`).
- **Changing it**: edit → `node test_step.cjs` → `python3 redeploy.py tools` / `conversation` (staging) → try with
  `chat.py` → the same with `--live`. `redeploy.py` pushes only the Code nodes' `jsCode` by update operations and
  publishes; a change to a node's inputs or wiring needs operations of its own (`add_notes_field.py` is the worked
  example) or a new workflow plus a pointer swap.

### n8n 2.48 — what changed for deploying (met 18 Nov 2026, after the upgrade from 2.15.1)

- **`update_workflow` no longer takes code**: it takes `operations` (`setNodeParameter`, `updateNodeParameters`,
  `addNode`, `removeNode`, `addConnection`, `setWorkflowSettings`, …). Whole-code deploy exists only as
  `create_workflow_from_code` (a NEW workflow id). Operations keep credentials intact (checked on the parent).
- **`execute_workflow`** needs `triggerNodeName`, takes `inputs: {webhookData: {...}}` (no `type` key) and returns at
  once; poll `get_workflow_execution` (the old `get_execution` is gone). `scripts/agent/mcp.py` does both.
- **The SDK parser mangles single quotes** in three places — all worked around in `build_agent.py`
  (`quotes_fix`, `js_literal`): (1) `matchingColumns: ['x']` → write `["x"]`; (2) in `output: [...]` sample lines use
  double-quoted strings and no `{}` inside strings; (3) inside `jsCode`, an array literal that starts with a
  single-quoted string (`['slot:' + …]`) — keep a space after `[` and before `]`. The three existing `*.sdk.js`
  sources in `context/` fail validation on 2.48 until (1) is applied to them.
- **The Anthropic model node**: version 1.3 (2.15.1) always sent `thinking: disabled`, which `claude-sonnet-5-5`
  rejects; version 1.6 has `thinkingMode: 'adaptive'` + `effort` and `promptCaching`. The agent uses 1.6.
- `scripts/n8n-mcp.py` still works as a generic caller; the sequence written under § Deploying below (update by
  code) is the 2.15 one and no longer applies.

## Scope A3′ — the plan as pinned (18 Nov 2026; built, see above)

**18 Nov: the plan moved back to n8n** (second brain, `context/orwatech/dad-clinic.md` § Scope A3′): the agent node on a Sonnet-class model with the booking tools attached again, guards inside the tools, explicit state in `meta:state`, switch and shift tools, relative and approximate times computed in code, a replay harness on the staging copy (first: Haiku vs Sonnet on the two stress tests), release on Orwa's word. Flowise on CT 144 only if a need shows that n8n cannot meet. The Flowise design below is kept as that later evolution.

### The 17 Nov Flowise design (later evolution)

Orwa's verdict after two stress tests: the A2 state machine is safe but cannot evolve — every deviation from
its script becomes a new regex. **Frozen as of 17 Nov; do not patch it further.** The next step moves the
dialogue into a proper agent harness on **Flowise** (`flowise.orwa.tech`, CT 126, 3.0.5 → upgrade first):
the model (Sonnet-class) is the policy with UI tools (`send_text` / `send_buttons` / `send_list`) and an
explicit state it updates through a tool; the booking tools and the guards (confirm-tap or explicit yes
before `book`, no double booking, identity from `$flow.sessionId` = the phone, medical never answered,
fallover) stay in code over HTTP — `Dads Clinic-Booking Tools` behind a webhook for now, Python later; n8n
keeps ingress (the parent posts each message or `[button:id]` tap to Flowise's prediction API and sends the
returned payload) and the Cal.com rails; a replay harness from the recorded conversations runs before any
publish. **17 Nov evening: the Flowise on CT 126 turned out to be compromised (CVE-2025-59528) and is shut down; the harness runs on a fresh container: **CT 144, `http://172.20.0.144:3000`, not public** — n8n reaches it over the container network, Orwa over the VPN** (second brain, `incident-2026-11-ct126-flowise.matter.md`). Order as planned before that: upgrade Flowise (database backup first) → Orwa builds a skeleton flow in the UI → export →
manage it through the REST API with a helper like `scripts/n8n-mcp.py`. Design and reasons: second brain,
`context/orwatech/dad-clinic.md` § Scope A3; thread `dad-clinic-bot.matter.md`.

Known A2 gaps left as they are: «فيه موعد بالعيادة بعد ساعة» is read as 'my booking'; a clinic/video switch at
the confirm card («اعمله عن بعد بلاش بالعيادة») is ignored.

## Scope A2 (16–17 Nov 2026) — the booking dialogue as a state machine, with buttons

After Orwa's live stress test of the model-driven dialogue (loops on a yes, re-asking, a pretended
reschedule that double-booked), the dialogue moved **out of the model into code**. The source is now
**generated**: `scripts/build-conversation-sdk.py` writes `context/whatsapp-ai-conversation.sdk.js`; edit
the generator, never the output. The state machine `SM(ctx, state, ai, results)` is one pure function
pasted into three Code nodes — `Decide` (before any tool call), `Decide 2` (after the first), `Compose`
(final) — because the SDK validator forbids real code in node config; each run asks for at most one more
tool (`need: yes` + `tool`) or returns the message. Two `Execute Workflow` nodes (`Tool Call 1/2`, both
`onError: continueRegularOutput`) call `Dads Clinic-Booking Tools` with `trusted: yes`.

- **State** lives in the patient's `chat_history` blob as `meta:state` (`st`: idle → type → day → time →
  alt → details_name → details_gender → confirm → booked; also hint, existing, cancel_confirm, fallover;
  plus type, slot, names, gender, existing booking, counters). `State Row` + `Save State` write it after
  the logger ran; `Build Prompt` reads it and resets a flow idle after 6 h.
- **The model** (Claude Haiku 4.5, temp 0.2, no tools) only extracts: `{intent, mood, type, when_text,
  first_name, last_name, gender, answer, reply}`; `reply` is used for info/administrative only. A button
  tap skips the model (`Is Button?`). While the machine is expecting an answer (name, gender, yes, type…)
  a short non-question is taken as that answer whatever the model's intent.
- **Interactive messages** are sent raw to Graph `v21.0/943723358817193/messages` (bearer *Clinic
  WhatsApp Access Token*, bound by id `Y1EuCsFwJILkYhHb`): reply buttons (≤3, titles ≤20 chars), lists
  (≤10 rows, titles ≤24, descriptions ≤72), `cta_url` for the fallover. Ids carry the type:
  `type:clinic|remote`, `day:<type>:<ymd>`, `half:<type>:<ymd>:am|pm`, `slot:<type>:<iso>`,
  `alt:<type>:<iso>`, `more_days`, `yes`, `other`, `cancelflow`, `g:m`, `g:f`, `chg`, `cxl`, `keep`,
  `yes_cancel`. The **parent** workflow routes `messages[0].type === "interactive"` to `Extract Message`,
  which rewrites the text as `[button:<id>] <title>` (edited by the CLI path on 17 Nov; the export before
  the change is `/root/parent-before-interactive.json` on CT 125). `Claim & Assemble` splits the id off.
- **Flow**: first booking intent → `bookings` (existing appointment? → buttons تغيير/إلغاء/إبقاء) → type
  buttons unless stated → day list (one row per day with its summary) → if a day has >10 slots, two
  half-day rows → time list (≤9 + «يوم آخر») → name (typed) → gender buttons → confirm card
  «نعم، ثبّت الموعد / وقت آخر / إلغاء» → `book` (or `reschedule` when changing). A typed day/time goes
  to `clinic_slots pick`; not free → list of nearest alternatives. `cancel` intent → cancel card → `cancel`.
- **Fallover** (deterministic): three turns without progress in one state, two tool errors in a row, or
  the model's `mood: frustrated` while in a flow → one `cta_url` message with the `/bookings/` link and the
  reception number; the machine then answers booking messages with the link only until a tap or a time.
- Debounce 15 s → 5 s. Medical: fixed sentence in `SM`. Reset clears the blob.
- **Verified 16–17 Nov on Orwa's number through the silent staging copy**: book → change (Cal.com v2
  `/bookings/{uid}/reschedule`, new uid, accepted at once) → cancel; and the full button path on test
  numbers up to the confirm card. Rollback: conversation version `f9180f93-64a7-4d71-afa9-8885e80c8fe2`
  (model-driven, gated), tools `c6483ef3-…`, parent import of `/root/parent-before-interactive.json`.

## Booking tools (16 Nov 2026) — clinic_slots / clinic_book / clinic_my_bookings

Since 16 Nov 2026 the agent has three tools, all backed by **one** sub-workflow, `Dads Clinic-Booking Tools`
(`IE2DmTy16BoXemgy`, source `context/booking-tools.sdk.js`), attached as *Call n8n Workflow* tool nodes in
`whatsapp-ai-conversation.sdk.js`. Design and the two incidents that motivated it: second brain,
`context/orwatech/dad-clinic.md` § *The bot's upgrade* and `dad-clinic-bot.matter.md`. The principle: **the bot
never states availability or scope from its own head** — hours and specialities are gone from the prompt; the
calendar answers through `clinic_slots`; a `medical` intent gets a **fixed reply in code** (`Prepare Reply`), so
the 24 Sep 2026 "not our speciality" sentence cannot be composed again.

- **Phone is never AI-filled.** Each tool node maps `phone` from `$('Claim & Assemble').first().json.phone`;
  the model fills only `type`, `from`/`to`, `hint`, `pick`, names, gender, notes via `$fromAI`.
- **No date/time arithmetic by the model.** `clinic_slots` returns each slot's `s` (ISO, UTC) and `t`
  (display, patient's zone, Arabic-Indic digits), per-day `summary_ar`, `days_without_slots_ar`. `pick` takes the
  patient's own words ("الثلاثاء عشرة وثلث", "بكرة الساعة ٣") and returns `pick.found` with the exact slot or
  `nearest`. Weekday names, today/tomorrow/next_week, Arabic hour words and "ونص/وثلث/إلا ربع" are parsed in
  the tool (`Prepare` Code node).
- **Time zone (remote only; clinic is always Asia/Amman):** phone prefix → IANA table; else the stored zone;
  else `hint` (a clock reading → offset → zone, a place, a UTC offset, "like Amman"); a multi-zone prefix with no
  hint returns `needs_hint` + `question_ar`, which the model relays verbatim. The zone is persisted as a
  `meta` entry in the `chat_history` blob (`wamid: meta:timezone`); the logger keeps `meta` entries outside its
  40-message trim, `Build Prompt` hides them from the transcript. The booking passes it as `attendee.timeZone`.
- **Draft state:** a found `pick` stores `meta:draft` {type, s, t, label_ar, timezone}; `Build Prompt` renders it
  as "حجز جارٍ" with what is still missing; `clinic_book` books **only the draft** (the model's `start_iso` is
  ignored) and clears it on success.
- **Hard gates on `clinic_book`** (added after a test booking leaked to production on 16 Nov): `no_draft` unless a
  pick found a slot; `not_confirmed` unless the patient's latest message is an explicit yes (regex) **and** the
  previous assistant message asked for confirmation. The model tends to call `clinic_book` one turn early; the
  gate turns that into the confirmation question.
- **Same rails as the website:** the tool mints the JWT `{phone, iat}` with *Dads Clinic-JWT Tokens for Verifying
  Phone Numbers* and posts `POST /v2/bookings` (`cal-api-version 2024-08-13`, bearer *Cal.com API Token* bound by
  **id** `kS5lmFm9lxUmOHxv` — the MCP does not auto-bind generic HTTP credentials) with `attendee.phoneNumber`,
  `bookingFieldsResponses.{attendeePhoneNumber, verificationToken, gender, notes}`, `metadata.source=whatsapp`.
  Cal.com → `BOOKING_REQUESTED` → Autoconfirm → `BOOKING_CREATED` → hub → reminders, unchanged. Verified
  end-to-end on 16 Nov with a real remote booking on Orwa's number (uid `vwwHaGuUjyiK4cmbpe5wRg`, cancelled).
- **Known inherited edge:** the hub's confirmation to the patient gives the hour in Amman time with the zone
  named, even for a remote patient abroad (the website flow does the same) — a phase-2 item.

### Deploying (the n8n MCP over HTTP, from a shell)

`scripts/n8n-mcp.py <tool> '<json>'` or `scripts/n8n-mcp.py <tool> <args.json> --file` speaks the n8n MCP server
(`.mcp.json` bearer; sets a User-Agent, Cloudflare 403s Python's default). Tools: `validate_workflow`,
`update_workflow`, `publish_workflow`, `execute_workflow`, `get_execution`, `search_nodes`, `get_node_types`.
Sequence for the conversation or tools workflow: edit the `.sdk.js` → `validate_workflow` → `update_workflow`
(draft) → **`publish_workflow`** (live). Gotchas met on 16 Nov:

- A **tool sub-workflow must be published** or every call returns *"Workflow is not active"* — and the agent
  then retries until `maxIterations`.
- The parser turns `\n` inside Code-node template literals into a real line break (the old external MCP did
  not): use `const NL = String.fromCharCode(10)` instead of `\n` escapes; `\d`, `\s`, `\u2060` survive.
- `.map()` and other real code in node config is a "security violation" — write arrays out literally.
- Credentials: dedicated nodes resolve `newCredential('name')`; generic HTTP auth and anything that must never
  be dropped is bound as `{ id, name }` (ids: `select id,name,type from credentials_entity`).
- The Telegram node parses text as **Markdown**: an unpaired `_`, `*`, `` ` `` or `[` in the message (e.g. a tool
  name like `clinic_slots`) fails the node with *"Bad request … can't parse entities"* and fires the Error
  Workflow — `Prepare Reply` strips those characters from `tools_used`. The staging copy cannot catch this (its
  Telegram node is a no-op); the first live turn did.
- Haiku guessed `type: remote` for a patient abroad who never asked for a video consultation (the stored zone
  line in the prompt suggested it). The `type` field now defaults to `clinic` and its description forbids inferring
  remote from the country; the prompt says the same.
- **Staging**: `Dads Clinic-WhatsApp AI Conversation STAGING (silent)` (`dZ7IHZfGwgtILMs0`) is the same code
  with the WhatsApp send, Telegram log and doctor/assistant forwards replaced by no-ops; the harnesses
  `Dads Clinic-Conversation STAGING TEST` (`fdPzp0g05FSWWozG`) and `Dads Clinic-Booking Tools TEST`
  (`gQCbfMXM43oWvxJt`) are webhook → Execute Workflow shells, **unpublished**, driven with
  `execute_workflow {"executionMode":"manual","inputs":{"type":"webhook","webhookData":{"method":"POST","body":{…}}}}`.
  ⚠️ A `clinic_book` through staging is a **real** booking (the tools workflow is live): never confirm a
  booking from a made-up number — the 16 Nov leak reached the doctor's Telegram.

## TODO — next Claude Code session

### 1. Apply style & tone fixes (the main remaining polish) — ✅ DONE
Root cause: the model wrote long, markdown-y, emoji-heavy text for a rich renderer
WhatsApp doesn't have. Fixed in the sub-workflow's **`Build Prompt`** system message
(new "أسلوب الرد" block) plus a belt-and-suspenders cleanup in **`Prepare Reply`**.
Live as of the published version (`activeVersionId 1f424ea8-…`). What the fix covers:

- **Brevity:** system prompt enforces 1–3 short sentences in a single connected
  paragraph, no lists.
- **No markdown / plain text only:** forbids asterisks (`*`), underscores (`_`),
  bullets, and headings. `Prepare Reply`'s `cleanReply()` also strips `*` `_`
  `` ` `` `•`/bullets, leading list dashes, and zero-width/`U+2060` chars — so
  history is stored clean too.
- **Topic-latching:** instructed to treat an already-named procedure/area as the
  subject and not re-ask "which operation?".
- **Calmer tone:** minimal/no emoji, professional register for an older patient base.
- **Bot identity (refinement, live):** the opening prompt line identifies it as the clinic's
  **automated assistant** ("أنت المساعد الآلي لعيادة الدكتور مؤمن ديرانية"). On the first
  message, or when addressed as the doctor (e.g. `كيفك يا دكتور`), it opens with one short
  self-intro ("أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية") and then answers directly.
  `Build Prompt` computes `isFirst = history.length === 0` and appends a first-message
  reminder. (Phrasing is stated positively — what we want — not as "don't say X"; earlier
  negative wording was removed as it was reactive baggage.)
- **Continuity (refinement, live):** the bot was re-introducing itself on every turn and
  answering follow-ups as if fresh (e.g. after discussing الناسور, `شو أنواع العمليات؟` got a
  whole-clinic answer instead of fistula-specific). Fixed with two prompt rules: (1) introduce
  only on the first turn / when addressed as the doctor, otherwise go straight to the answer;
  (2) an explicit "continue the prior topic" rule with a concrete الناسور example. **Root cause
  was prompt, not memory** — see the diagnostic note below.
- **Pricing brevity (refinement, live):** when asked a price, give one range (low→high)
  without enumerating each surgical option or naming techniques (LIFT/FiLaC), unless the
  patient asks for detail — the first version dumped a full 3-option breakdown.
- **Numerals (refinement, live):** replies use Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) for prices
  and counts, but **phone numbers stay Western digits in local format** (`0799133299` /
  `0798872899`) so WhatsApp keeps them tap-to-call (Arabic-Indic digits don't linkify).
  The clinic/doctor numbers in the prompt were switched to that local Western form too.

### 2. Data-retention page — ✅ DONE
`src/pages/data.md` ("حفظ البيانات وحذفها", route `/data`) has a "سجل محادثات واتساب"
entry (section ٥) disclosing per-phone retention, the 90-day inactivity auto-delete
(matches `Dads Clinic-Prune Chat History`), and the self-service reset. It's also listed
in the "how to request deletion" section. This lives on **`/data`, not `/privacy`** — the
general privacy policy was intentionally left untouched; retention/deletion specifics belong
on the data page. Date bumped to تموز ٢٠٢٦. (Ships on next site deploy.)

### 3. Price-quoting policy — ✅ decided (OK to quote)
Orwa signed off on the bot volunteering surgical price ranges over WhatsApp. Behaviour
tuned so it quotes a single concise range (not a per-option breakdown) unless the patient
asks for detail. Still worth a final confirmation from Dr. Mu'men himself when convenient.

### 4. Debounce tuning (optional)
Single-message latency is ~22s (15s wait + model). Consider shortening the window
to ~10–12s or making it adaptive (reply faster when the message ends in `؟`).

### 5. Parent `messages[]` batching (latent)
The parent reads only `messages[0]`. If WhatsApp ever delivers a burst as one
batched webhook (multiple entries in `messages[]`), the extras are dropped before
the sub-workflow. Consider looping over `messages[]` in the parent.

### 6. Housekeeping
- Ensure `Refresh Knowledge` and `Prune Chat History` are **active** (scheduled);
  run `Refresh Knowledge` once to (re)seed `clinic_knowledge` after any reset.
- Delete the disabled old AI tail nodes in the parent (Build Prompt Context →
  Clinic AI Assistant → … → Send to Assistant) once the sub-workflow is trusted.
