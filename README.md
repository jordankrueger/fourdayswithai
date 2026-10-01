# carrd-starter

Astro static-site starter template for migrating one-page sites off Carrd onto
GitHub + Cloudflare Pages. Clone it once per site; the only file you normally edit
is `src/site.config.ts`.

## Quick start

```bash
npm install
npm run dev      # local dev server
npm run build    # static build to dist/
npm run test     # vitest (form-handler unit tests)
npx astro check  # type/diagnostics check
```

## Editing a site — `src/site.config.ts`

Everything per-site lives in one typed object. Fields:

- `domain` _(required)_ — bare domain, e.g. `"example.com"`. Used for canonical URL + footer.
- `title` _(required)_ — site/brand name (also the hero eyebrow).
- `description` _(required)_ — meta description + OpenGraph/Twitter description.
- `themeColor` _(required)_ — hex; drives the `--theme` CSS variable (headings, links).
- `accentColor` _(required)_ — hex; drives the `--accent` CSS variable (buttons, highlights).
- `analyticsId` _(optional)_ — when set, `Analytics.astro` emits its snippet; when omitted, nothing.
- `hero` _(required)_ — `{ heading, subheading?, image? }`.
- `links` _(optional)_ — `LinkItem[]` (`{ label, href }`), rendered as a link list.
- `cta` _(optional)_ — `{ label, href }`, rendered as a call-to-action button section.
- `bio` _(optional)_ — `{ heading?, body, image? }`.
- `form` _(optional)_ — `{ enabled, toEmail, n8nWebhook? }`. When `enabled`, the contact form renders.
- `socials` _(optional)_ — `LinkItem[]` for the footer.

Sections render only when their config key is present, so a minimal site is just
`domain/title/description/themeColor/accentColor/hero`.

## Forms

`functions/api/submit.ts` is a Cloudflare Pages Function with two branches.

**Contact form** (`form.enabled`, `ContactForm.astro`): validates `email` + `message`, sends via
**Resend**, redirects (303) to `/thanks`. A failed send is logged (`wrangler pages deployment tail`)
and answers 502. Needs `RESEND_API_KEY`, `FORM_TO`, `FORM_FROM`.

**Newsletter signup** (form action `/api/submit?_topic=newsletter`): double opt-in through
`functions/_shared/listmonk-signup.js` (copied from jordankrueger/jobseekersunion, see its header).
Flow: same-Origin + urlencoded + 4 KB cap, hostname allow-list, honeypot `_gotcha` (any non-empty
value, repeats included, is a bot: 303 `/thanks`, nothing else), then create the subscriber with
`lists: []`, attach list 8 via `PUT /api/subscribers/lists` (status `""`), and send one branded
transactional confirmation by `subscriber_email`. An already-pending address gets no second
message. Never uses `/api/public/subscription` (Listmonk v6 would send the shared opt-in email).
List/sender settings live in `functions/_shared/fourdays-config.js`; the email is
`email/fourdays-confirmation.html` (the Listmonk transactional template).

### Pages environment variables (set per-site at deploy, never committed)

- `RESEND_API_KEY`, `FORM_TO`, `FORM_FROM` — contact form.
- `FOURDAYS_LISTMONK_API_TOKEN` (secret) — Listmonk API user `fourdays-signup`.
- `FOURDAYS_CONFIRMATION_TEMPLATE_ID` — Listmonk transactional template id.
- `FOURDAYS_ALLOWED_HOSTS` — `fourdayswithai.com,www.fourdayswithai.com`.

Any missing newsletter binding answers 503 and does nothing.

## Deploy (Cloudflare Pages)

- Build command: `npm run build` · Output dir: `dist/`
- Connect the repo to a Pages project on the correct Cloudflare account.
- Add the env vars above if the site has a form.
- Attach the custom domain once DNS is on Cloudflare.

## Structure

- `src/site.config.ts` — the per-site config contract (single source of truth).
- `src/layouts/BaseLayout.astro` — HTML shell, sets CSS vars from config, renders SEO/Footer/Analytics.
- `src/components/` — `SEO`, `Analytics`, `Footer`, `ContactForm`, and `sections/` (Hero/Links/CTA/Bio).
- `src/pages/` — `index.astro` (composes sections) and `thanks.astro`.
- `functions/api/submit.ts` — Cloudflare Pages Function for form handling.
- `src/styles/base.css` — shared styles, driven by `--theme`/`--accent`.
