# AI Providers (Gen AI page generation)

FiestaBoard's **Gen AI** button (the Sparkles icon in the page editor)
lets you describe a page in natural language and have an LLM draft a
template for you. You then review and save the result yourself —
nothing is auto-saved.

FiestaBoard ships **without any bundled LLM credentials**. You bring
your own provider, your own API key, and your own model list.

Two protocols are supported out of the box:

- **OpenAI-compatible** chat-completions — one-click presets for
  OpenAI, OpenRouter, DeepSeek, Mistral, Together AI, and
  Fireworks AI, plus local servers Ollama, LM Studio, llama.cpp, and
  vLLM. Any other OpenAI-compatible endpoint works too.
- **Anthropic Messages API** — direct access to `api.anthropic.com`
  using a Claude API key.

## Choosing a provider

We recommend **[OpenRouter](https://openrouter.ai)** for most users.
A single API and key gives you access to hundreds of models from
OpenAI, Anthropic, Google, Meta, Mistral, DeepSeek, and others, with
pay-as-you-go billing and easy model switching from the FiestaBoard
dropdown.

> **Disclosure:** **FiestaBoard receives no referral fees,
> kickbacks, or affiliate commissions from OpenRouter.** There's no
> `?ref=` link in our docs and no partner agreement — we just like
> the product. If you'd prefer a direct relationship with one
> provider, any other preset works equally well.

If you already pay for OpenAI, Anthropic, or another provider,
prefer the matching preset and use your existing key. For
fully-local inference, pick Ollama, LM Studio, llama.cpp, or vLLM
(see the JSON-adherence caveat in the **Recommended models**
section).

## Quick setup with preset pills

In **Settings → AI Providers**, **Add provider** first asks what kind of provider it is: **Sign in** (ChatGPT, OpenRouter, Hugging Face; saved at once, then the sign-in panel and **Load models**), **Use an API key** (a cloud preset: key and model only), **Run it on my network** (a local preset: editable server address and model), or **Advanced (custom endpoint)** (the full form, whose **Quick presets** pills auto-fill **Name**, **Base URL**, and **Protocol**). A saved provider opens in the view matching its fields (`providerSetupKind` in `ai-settings.tsx`), with the rest of the form under **Advanced**; nothing is stored to record the kind.

The current preset list, sourced from `web/src/components/settings/ai-settings.tsx`:

- **Cloud:** OpenRouter, OpenAI, Anthropic, DeepSeek, Mistral, Together AI, Fireworks AI.
- **Local:** Ollama (`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`), llama.cpp (`http://localhost:8080/v1`), vLLM (`http://localhost:8000/v1`).

## Configuration

1. Open **Settings → AI Providers**.
2. Toggle the top switch to **Enabled**.
3. Click **Add provider**, choose **Advanced (custom endpoint)** for the full form, and fill in:
   - **Name** — any label, e.g. `OpenRouter` or `Claude`.
   - **Protocol** — pick `OpenAI-compatible` or `Anthropic`. The
     quick-pick buttons below also set this for you.
   - **Base URL** — the API root, e.g.
     `https://openrouter.ai/api/v1` or `https://api.anthropic.com/v1`.
     Use a **Quick preset** pill to auto-fill this — see
     [Quick setup](#quick-setup-with-preset-pills).
   - **API Key** — paste the key. It is stored on this device's
     `data/config.json` and is masked (`***`) on read.
   - **Models** — type each model id and press Enter or click `+`.
     The format depends on your provider:
     - OpenRouter: `openai/gpt-4o-mini`, `anthropic/claude-opus-4-8`, `anthropic/claude-sonnet-5`, `anthropic/claude-haiku-4-5`
     - Anthropic direct: `claude-opus-4-8`, `claude-sonnet-5`, `claude-haiku-4-5`
     - OpenAI direct: `gpt-4o-mini`, `gpt-4o`

     See the **Recommended models** table below for a full list.
   - **Default model** — picked automatically once you add at least
     one model.
4. (Optional) Click **Test connection** to send a one-token smoke
   test and confirm credentials and connectivity.
5. Click **Save changes**.

If you configure more than one provider, mark one as the default
using the **Make default** button.

## Recommended models

These all work well with the FiestaBoard prompt format. Any current chat-completion model the provider exposes will work — these are just sensible defaults.

| Provider     | Protocol  | Model                                  | Notes                                   |
| ------------ | --------- | -------------------------------------- | --------------------------------------- |
| OpenRouter   | OpenAI    | `openai/gpt-4o-mini`                   | Cheap, fast, reliable JSON output.      |
| OpenRouter   | OpenAI    | `anthropic/claude-opus-4-8`            | Best quality, higher cost.              |
| OpenRouter   | OpenAI    | `anthropic/claude-sonnet-5`            | High-quality, moderate cost.            |
| OpenRouter   | OpenAI    | `anthropic/claude-haiku-4-5`           | Cheap, fast Claude via OpenRouter.      |
| OpenAI       | OpenAI    | `gpt-4o-mini`                          | Same as via OpenRouter.                 |
| Anthropic    | Anthropic | `claude-opus-4-8`                      | Best quality; direct, no markup.        |
| Anthropic    | Anthropic | `claude-sonnet-5`                      | High-quality; direct, no markup.        |
| Anthropic    | Anthropic | `claude-haiku-4-5`                     | Cheaper, fast.                          |
| Local Ollama | OpenAI    | `qwen2.5:14b-instruct` or larger       | Needs a model that follows JSON.        |

> **Note:** Model IDs are versioned and providers periodically rotate them. This table is updated periodically, but the authoritative list of current Claude model IDs lives at [docs.anthropic.com](https://docs.anthropic.com/). If a suggested ID returns an "unknown model" error, check there for the current name.

The Anthropic protocol pins a stable `anthropic-version` header in `src/ai/protocols.py`, so any model ID Anthropic accepts on that version works — earlier IDs like `claude-3-5-sonnet-20241022` are still valid if you've configured them. Smaller (≤ 7B) local models often struggle to emit valid JSON for the FiestaBoard schema; if you see frequent "Could not parse JSON" errors, switch to a larger or instruction-tuned model.

## Privacy

When you click **Generate**, FiestaBoard sends to the provider you
configured:

- The system prompt (board dimensions, character set rules, JSON
  schema).
- **Your prompt text.**
- **The variable list of all enabled plugins** (names + descriptions
  and max widths). This may include data such as transit station IDs
  or location names that you have configured.
- Up to a handful of example pages drawn from plugin manifests.
- Optionally, the **current draft page** (only when you tick "Use
  current page as a starting point").

API keys are stored locally and never sent to any FiestaBoard-hosted
service — there is no FiestaBoard AI proxy.

## AI Chat

Beyond the one-shot **Gen AI** button, FiestaBoard has an **AI Chat**
assistant (FiestaBot) for back-and-forth work. Open it from the assistant
button in the sidebar; it is available on every screen.

Type a request like "make a weather page for the morning" and the reply
streams token-by-token. To act, FiestaBot calls **the same tools the MCP
server exposes to external clients** — `create_page`, `create_schedule`,
`configure_plugin`, `update_setting`, and the read tools (`list_pages`,
`get_plugin_data`, `render_page_preview`, …). One turn can run several
tools in a row: each call is shown in the panel before it runs and its
result after, and the app walks you to the screen where the change lands.

Execution model:

- **Read-only tools run immediately** and freely (listing, previewing,
  validating).
- **Writes run immediately too** (creating a page, adding a schedule,
  changing a setting). The panel shows the call, then the result; the
  change is real, not a draft.
- **Destructive tools follow the approval mode** (#2021). Every tool in
  the `approve` tier of `src/ai/tool_policy.py` (the tools the MCP server
  annotates `destructiveHint`: `delete_page`, `delete_schedule`,
  `delete_collection`, `delete_plugin_instance`, `uninstall_plugin`,
  `remove_board`, `delete_panel`, `run_display_action`) pauses the turn
  with an Approve/Deny prompt in **Ask** (the default) and runs without
  asking in **Auto** (the pill in the panel header, `approval_mode` on
  `PUT /settings/ai`). "Approve and don't ask again in this chat" on the
  card is Auto for one conversation. Calls that ran unasked are badged
  *auto*.
- **Some calls always wait**, in every mode
  (`src.ops.registry.always_pauses`; flagged `system_gated` on the wire):
  - the system and code tier (`ALWAYS_PAUSE`): `restart_system`,
    `shutdown_system`, `trigger_system_update`, `disconnect_wifi`,
    `forget_wifi_network`, `install_plugin`, `update_plugin`,
    `update_all_plugins`;
  - `update_setting` for `release_channel`, `auto_update`, `hdmi_kiosk`,
    `plugins.auto_update`, `ai.providers` and the MQTT broker host/port
    (`ALWAYS_PAUSE_SETTINGS`);
  - key-moving arguments (`ALWAYS_PAUSE_ARGS`): `update_board` with
    `host`/`api_mode`, `configure_display`, `run_display_action` with
    `output_config`, `configure_plugin` touching an address or sign-in
    field, and `create_plugin_demo_page(recreate=True)`.

  The assistant cannot change the approval mode itself (`update_setting`
  refuses `approval_mode`).
- **The hub keeps the approval, not the browser** (`src/ai/approvals.py`).
  Each pause is recorded for the caller it was made for (credential kind,
  scope and user). A `resume: approve` runs only a recorded call, once,
  with the recorded name and args, within 30 minutes. The store is in
  memory, so a restart drops every pending approval, and the user asks
  again. A denial settles the pause too.
- **Every tool has a chat tier** (`CHAT_TOOL_TIERS` in
  `src/ai/tool_policy.py`: read, write, approve, system). A tool with no
  row is neither taught nor run, and a gated tier is taught as
  destructive whatever its annotations say. `tests/ai/test_approvals_and_policy.py`
  fails when the table and the tool list drift.
- **A stored key never follows a new address.** The executors refuse
  (`code: key_required`) a `configure_plugin`, `update_board`,
  `configure_display`, `run_display_action` or MQTT broker change that
  would keep a stored key under a new host; the user makes it in the web
  UI with the key. This holds for `/mcp` too. A moved AI provider is
  instead saved without its key.
- **No Git installs from the chat.** `install_plugin` with `repository`
  or `branch` is refused and not taught; Integrations → Add from Git
  remains.
- **`POST /ai/operations` is outside this policy.** It runs the same
  executors for a browser session (equal to calling REST), a phone (its
  own table in `src/ai/phone_tools.py`, with step-up) or anyone on a
  sign-in-off install (equal to the open REST API). It records no pauses
  and applies no chat tiers. No web code calls it today.
- **Questions** — when a request is ambiguous FiestaBot asks (with
  one-click choices where it can) and waits for the answer.
- **Stop** ends the turn; a tool that was already running finishes so
  nothing is left half-applied.

AI Chat uses the **same configured provider and model** as the Gen AI
button. The tool list is generated from the MCP server's own tool
descriptions, so it costs more context than a plain prompt (roughly
25 KB); `GET /pages/ai/context?include_tools=1` shows exactly what the
model is taught.

## Limitations

- Two protocols supported: OpenAI-compatible chat completions, and
  the Anthropic Messages API. Other native APIs (Google Gemini,
  Cohere, …) can be reached today through OpenRouter, or added by
  registering a new entry in `src/ai/protocols.py`.
- The Gen AI button never saves; AI Chat's writes are real, with the
  destructive ones behind an approval step.
- No image/vision input.
- A modest per-process rate limit applies to `/pages/ai/generate` to
  protect against runaway clients (1 second between calls, 2
  concurrent).
