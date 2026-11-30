# PotionDex

PotionDex is a cozy, open-source daily-habit platform for discovering, remixing, and equipping AI workflows called **Potions**.

## What it includes

- Daily Potion spotlight and ritual filters
- Local Potion Belt and brewing streaks
- Weather and public-data previews
- Curated Pantry MCP allowlist
- Remixable prompts and folder-based `SKILL.md` playbooks
- VS Code, Claude Desktop, and Cursor setup packages
- GitHub Pull Request publishing for community submissions
- Coolify-ready standalone Astro deployment

## Development

```sh
npm install
npm run dev
npm run build
npm start
```

The app listens on `0.0.0.0:4321` in production.

## Environment

Copy `.env.example` and configure only the GitHub publishing credentials on the server:

- `GITHUB_TOKEN`
- `GITHUB_REPO_OWNER`
- `GITHUB_REPO_NAME`

PotionDex never collects, stores, or proxies MCP OAuth credentials or user conversations.

### Private Linear → Notion runtime

The private prototype uses short-lived server-memory OAuth sessions. It does not persist user access or refresh tokens.

Configure these Coolify environment variables after registering PotionDex OAuth applications:

- `OAUTH_REDIRECT_BASE=https://potiondex.com`
- `LINEAR_CLIENT_ID`
- `LINEAR_CLIENT_SECRET`
- `NOTION_CLIENT_ID`
- `NOTION_CLIENT_SECRET`
- `NOTION_PARENT_PAGE_ID`

The redirect URI for a provider app must be:

- Linear: `https://potiondex.com/api/private/oauth/callback?provider=linear`
- Notion: `https://potiondex.com/api/private/oauth/callback?provider=notion`

Restart the application after changing provider credentials. Sessions expire after 20 minutes and are cleared after a private sync or disconnect.

## Data

- Pantry: `src/data/pantry.json`
- Potions: `src/data/potions/*.json`
- Zod collections: `src/content/config.ts`

## License

MIT. See `LICENSE`.

## Support

PotionDex is free and open source. You can help keep the project, verified Pantry, and community reviews growing:

- [GitHub Sponsors](https://github.com/sponsors/georgesmith9914)
- [Support on Ko-fi](https://ko-fi.com/M1P22BJ8BB)

Community Potions can include an optional `tip_url` for their creator. Platforms such as Ko-fi or a personal funding page can be used once their public URL is provided.
