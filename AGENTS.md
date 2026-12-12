<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.

<!-- LOVABLE:END -->

## Kaliza frontend architecture

- Keep the agent as the customer growth workspace at `/`; billing at `/billing` is a supporting account experience and `/admin` is a distinct internal prototype console.
- Keep mock records, models and service behavior in `src/features/agent`, separate from reusable contextual reports and workspace orchestration, so real integrations can replace the mock services.
- Prototype account profiles and conversation changes stay in memory; do not create real accounts, launch campaigns, charge funds, or claim connected audio services.
- Voice simulation uses cancellable state transitions and shares conversation messages with text; interrupts cancel the active generation and truncate its response.
- Visual system lives in src/styles.css and .lovable/design.md; the empty workspace uses `data-empty` on `.workspace` to center greeting and composer, so keep starters rendered after the composer.
- Use the in-memory finance store for billing, wallet reports, campaign status and admin reconciliation so simulated financial actions cannot create contradictory balances; financial rule calculations live in a pure model with tests.
- Admin roles are explicit simulation controls, never authentication; real administrative access must be validated server-side before introducing private data or live actions.
- Financial and operational styles use a separate token-based stylesheet loaded by the root head so account and internal screens do not change the agent canvas.
- Signed-in screens render inside `AppShell` (src/components/app/app-shell.tsx), the original Kaliza sidebar, so navigation is consistent; account routes wrap their page in `ShellPage`.
- Bundle brand images as files in src/assets (not Lovable CDN `/__l5e` paths) — the app is also deployed on Netlify, where CDN paths 404.

## Subscription package architecture
- Keep saleable packages in subscription_plans and production settings in their entitlements; render public and customer features through package-terms so admin edits cannot drift from pricing.
- Preserve historical catalogue identities and purchase snapshots when replacing offers; retired offers must not revoke already-paid entitlement access.
- Enforce production capacity atomically in job-table triggers using the locked active subscription period across all businesses; provider calls only follow a successful job insert.
- Use purchased video specifications rather than global defaults when the subscription snapshot provides them; retain provider actual-cost settlement and its multiplier.
