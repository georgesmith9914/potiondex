# Product Vision & Engineering Brief: PotionDex

## 1. What We Are Building

**PotionDex** is the "IFTTT meets Pinterest" for the AI era—a playful, open-source, daily-habit platform where everyday people (writers, students, music lovers, gamers, and busy professionals) discover, remix, and 1-click **"Equip"** fun, practical AI workflows called **Potions** (Recipes).

Instead of intimidating users with JSON configs, terminal commands, or MCP protocol jargon, we turn multi-tool AI automation into **everyday alchemy**:
- **Ingredients** = Verified, safe MCP servers (e.g., Spotify, Weather, Google Calendar, Notion, Dice Roller).
- **Spices** = Playful system prompts, personality presets, and clear rules for how those tools work together.
- **Skills** = Reusable, folder-based procedural playbooks (`SKILL.md`) that teach the AI how to perform a repeatable workflow with MCP tools, references, and safety constraints.
- **Potion Cards** = Visual, collectible, remixable cards that anyone can equip into their favorite AI client (VS Code GitHub Copilot, Claude Desktop, Cursor, or local LLMs) in one click.

## 2. Core Design & UX Philosophy

- **Cozy, Tactile & Jargon-Free:** Avoid sterile developer-tool dark themes. Style the UI like a warm, collectible card gallery and alchemist's desk (warm cream parchment backgrounds, terracotta/sage/amber accents, crisp emoji/pixel badges, and clean typography).
- **Plain-English Permissions Only:** Never expose raw technical transport flags or server URLs on the main card UI. Show human-friendly permission badges (e.g., *"Reads your calendar"*, *"Creates Spotify playlists — Cannot delete files"*).
- **Viral & Remix-First:** Every Potion Card includes a prominent **"Remix"** button that pre-fills the visual builder and credits `remixed_from`. Every card page generates clean OpenGraph preview metadata so links look great when shared on X, Reddit, Discord, and TikTok.
- **Donation & Creator-Friendly:** 100% free and open-source (MIT), sustained by community donations (Ko-fi / GitHub Sponsors) and optional creator tip links (`tip_url`) on Potion Cards. Never add paywalls or user lock-in.

## 3. Daily Habit Engine (Zero-Backend Retention Loops)

Design the homepage and equip flow around recurring daily rituals rather than one-off novelty:

- **Time-of-Day Ritual Filters:** Organize Potions by daily moments: `8 AM Kickoff`, `Midday Reset`, `6 PM Wind-Down`, `Study & Focus`, and `Weekend Play`.
- **"Today's Brew" Daily Spotlight:** Display a prominent rotating **"Today's Brew"** card at the top of the homepage (deterministic rotation based on the current date/day-of-week) featuring a dynamic recipe that pulls live daily data (weather, calendar, new music).
- **"My Potion Belt" & Local Streaks (`localStorage`):** Allow users to pin 3–5 favorite Potions to a persistent quick-launch bar stored strictly in browser `localStorage`—complete with 1-click **"Copy Today's Starter Prompt"**, local brewing streak counters, and unlockable collector badges (no user accounts or database required).
- **Optional `.ics` Routine Reminders:** Include a **"Remind Me Daily"** button on Potion pages that generates a downloadable `.ics` calendar reminder linking straight back to that Potion.

## 4. Non-Negotiable Architectural & Safety Guardrails

Learning from the failures of centralized AI apps (like Character.AI), enforce three strict boundaries:

1. **Zero AI Compute & Zero Chat Storage:** We NEVER run user LLMs, proxy live MCP traffic, or store user conversations/OAuth tokens on our server. Execution happens 100% inside the user's own AI client.
2. **Git-as-a-Database:** All pantry ingredients (`src/data/pantry.json`) and published Potions (`src/data/potions/*.json`) live as typed, human-readable JSON files in this Git repository, validated with Zod via Astro Content Collections.
3. **Curated Pantry Allowlist:** Community Potions can only combine verified ingredients from `pantry.json`—never arbitrary unverified external server URLs—to protect non-technical users from malicious servers.

## 5. Tech Stack & Self-Hosted Coolify Deployment

- **Framework:** Astro 5 + TypeScript + Tailwind CSS, configured with `@astrojs/node` in `standalone` mode (listening on `0.0.0.0:4321`) for self-hosted deployment on **Coolify**.
- **Server Endpoints:**
  - `GET /api/health` returning `200 OK` JSON for Coolify container health checks.
  - `POST /api/publish` validating user-submitted Potion JSON against `pantry.json` and opening an automated Pull Request on GitHub via Octokit using `GITHUB_TOKEN`, `GITHUB_REPO_OWNER`, and `GITHUB_REPO_NAME` from `process.env` (with basic rate limiting).
- **Multi-Client "Equip" Engine (`src/utils/equip.ts`):** Converts any Potion JSON into downloadable/copyable native configs:
  1. **VS Code (GitHub Copilot):** Generates `.mcp.json` (`mcpServers`), `.github/agents/<id>.agent.md` (YAML frontmatter with scoped `tools` list + Markdown persona instructions), `.github/prompts/<id>.prompt.md` for `/slash-command` habits, AND one `.github/skills/<skill-id>/SKILL.md` file per bundled skill with YAML frontmatter and procedural instructions.
  2. **Claude Desktop / Claude Code:** Generates `claude_desktop_config.json` snippet + starter prompt.
  3. **Cursor:** Generates `.cursor/mcp.json` + `.cursor/rules/<id>.mdc`.

## Core Data Schemas

1. **Ingredient (`pantry.json`):** `id`, `name`, `emoji`, `category`, `transport` ("http" | "stdio"), `url` or `command` + `args`, `tools` (`name` and `description`), and a plain-English `permission_badge`.
2. **Potion (`potions/*.json`):** `id`, `title`, `tagline`, `author`, optional `tip_url` and `remixed_from`, `vibe_tags`, `ingredients` (`ingredient_id` and `allowed_tools`), `system_prompt`, `starter_prompt`, optional reusable `skills` (`id`, `name`, `description`, `instructions`), and optional daily-habit fields such as `time_anchor`, `daily_dynamic`, `slash_command`, and `reminder_minutes`. Skills are procedural playbooks, not general prompt copies; they may define ordered steps, required tool approvals, output formats, references, and safety constraints.

## 6. How Copilot Should Work With Me

- Keep code modular, strongly typed with TypeScript + Zod, and free of heavy runtime dependencies so the Docker container runs smoothly on a modest Coolify VPS.
- Ensure every starter Potion created in `src/data/potions/` uses at least one dynamic live-data ingredient (like weather, calendar, or search) so it produces fresh daily outputs.
- Package reusable procedures as folder-based Skills. Keep skill instructions concrete and separate from the agent persona: Skills contain ordered steps, tools allowed for each step, expected output structure, reference paths, and safety boundaries. Export them as `.github/skills/<skill-id>/SKILL.md` with YAML `name` and `description` frontmatter where supported.
- Keep all UI copy witty, warm, and encouraging—written for everyday humans, never dry enterprise boilerplate.
