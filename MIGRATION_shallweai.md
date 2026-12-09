# Cutover runbook: jain.swapncore.com to jaini.shallweai.com

Status: PREPARED, nothing pushed, merged, deployed or changed in any console.
Branches (all named `domain-shallweai`, in git worktrees):

| Repo | Worktree | Becomes |
|---|---|---|
| web | `/Users/swapn/JainYuka/jain_dom` | pushed to `jayneelv68/jaini-web` `main` (the NEW site) |
| redirect | `/Users/swapn/JainYuka/jain_redirect` (own git repo) | a commit on `swapncore/jain` `main` replacing the old site |
| backend | `/Users/swapn/JainYuka/cc_dom` | merged to `swapncore/compliance_core` `main` (Railway deploys) |
| app | `/Users/swapn/JainYuka/app_dom` | merged to `swapncore/JainiApp`, shipped in the next build |

Target state: site, app links, share links and sign-in links on `https://jaini.shallweai.com`;
email on `shallweai.com` (`hello@` contact and reply-to, `notifications@` sender).
`jain.swapncore.com` keeps working for at least 12 months as a redirect alias.

Two repos, two domains, so there is no gap on either host: the new site lives in
`jayneelv68/jaini-web` (Pages custom domain `jaini.shallweai.com`); the old repo
`swapncore/jain` keeps its CNAME `jain.swapncore.com` and, at cutover, receives the redirect site.

---------------------------------------------------------------------------------------------

## 1. Founder actions BEFORE cutover (safe, no user impact), in order

1. **DNS: `jaini` CNAME to `jayneelv68.github.io`** (NOT `swapncore.github.io`). Do this first.
   It serves the placeholder page today, which lets GitHub issue the HTTPS certificate in advance
   (up to about an hour). Check: `gh api repos/jayneelv68/jaini-web/pages --jq '.https_certificate.state, .https_enforced'`
   then `gh api -X PUT repos/jayneelv68/jaini-web/pages -F https_enforced=true` once the cert is `approved`.
2. **Zoho Mail for shallweai.com** (so `hello@` and `verify@` exist; the code already sets Reply-To to
   `hello@shallweai.com`). Add the domain in Zoho, create mailboxes `hello@`, `verify@` (and `dmarc@`
   or an alias, to receive DMARC reports). Add the records Zoho shows: MX (e.g. `mx.zoho.com` 10,
   `mx2.zoho.com` 20, `mx3.zoho.com` 50; use `.eu` / `.in` hosts if your Zoho data centre is not US),
   the Zoho DKIM TXT (`zmail._domainkey`, value from Zoho), and SPF (see below).
3. **Resend: add domain `shallweai.com`** (Domains > Add Domain). Add the records it displays
   exactly: DKIM TXT (`resend._domainkey`), and the return-path records, which by default live on the
   `send` subdomain (MX `send` to Amazon SES feedback host, TXT `send` `v=spf1 include:amazonses.com ~all`).
   Because they are on `send.`, they do NOT touch the root SPF. Wait for "Verified".
4. **One merged SPF record at the root.** A domain may have exactly ONE `v=spf1` TXT record.
   - Default Resend setup (return-path on `send.`): root SPF is Zoho only:
     `shallweai.com TXT  v=spf1 include:zoho.com ~all`   (`include:zoho.eu` / `zoho.in` for those regions)
   - If Resend instead asks for SPF on the root: merged value
     `shallweai.com TXT  v=spf1 include:zoho.com include:amazonses.com ~all`
   Use whatever Resend's dashboard shows for the include; do not publish two SPF records.
5. **DMARC:** `_dmarc.shallweai.com TXT  v=DMARC1; p=none; rua=mailto:dmarc@shallweai.com`
   (start at `p=none`; tighten after reading reports for a few weeks).
6. **Firebase console > Authentication > Settings > Authorized domains: ADD `jaini.shallweai.com`.
   KEEP `jain.swapncore.com`** (old app builds and not-yet-expired emailed links use it).
   Without this, sign-in emails whose continue URL is on the new host fail.
7. **Google Cloud console > APIs and Services > Credentials > the Web OAuth client** (used by Google
   Sign-In on the website): Authorized JavaScript origins, ADD `https://jaini.shallweai.com` (keep the
   old one). Authorized redirect URIs: the Firebase handler `https://jaini-web.firebaseapp.com/__/auth/handler`
   is unchanged (authDomain is still the firebaseapp.com host); only add a new redirect URI if a client
   you use lists one on the old host. iOS and Android OAuth clients are keyed by bundle id/package, nothing to do.
8. **Amazon Associates:** Account Settings > Manage Your Websites and Mobile Apps: add
   `jaini.shallweai.com` (and the app). Keep the old entry.
9. **App Store Connect (later, with the next submission):** Privacy Policy URL
   `https://jaini.shallweai.com/privacy.html`, Support URL `https://jaini.shallweai.com/`, Marketing URL
   `https://jaini.shallweai.com/`; contact email `hello@shallweai.com`. Play listing: same, when Android exists.
10. **Apple Developer:** nothing to register. Associated Domains is an entitlement generated from
    `app.json` at build (see step 6, app).

Gate before cutover (all must be true): placeholder reachable over HTTPS at
`https://jaini.shallweai.com`; Resend shows the domain Verified; a test send from
`notifications@shallweai.com` (Resend dashboard) lands in a mailbox, not spam; `hello@shallweai.com`
receives a test message; `jaini.shallweai.com` appears in Firebase Authorized domains.

---------------------------------------------------------------------------------------------

## 2. Cutover order (each step has verification and rollback)

I recommend backend FIRST (a deviation from "web first"): the new site makes API calls from the
new origin and needs CORS to allow it; the backend change is backward compatible (accepts both origins,
sign-in and sender defaults stay old), so deploying it early costs nothing. Expected total: about 30 minutes.

### Step 1. Backend deploy (CORS accepts both; email links on new host)
- `cd /Users/swapn/JainYuka/cc_dom && git push origin domain-shallweai:main` (or merge as you normally do). Railway auto-deploys.
- Effect: CORS allows both origins always (even if Railway's `ALLOWED_ORIGINS` still lists only the old one);
  email footer/logo links point at the new host; Reply-To is `hello@shallweai.com`. `SIGNIN_CONTINUE_URL`
  and `FROM_EMAIL` still default to the OLD values.
- Note: until Step 2 is done, email footers and the logo in any email sent point to a host that does not
  yet have `logo.png` (the placeholder). Do Step 2 straight after, or accept a few minutes of a missing logo.
- Verify: `curl -s -D- -o /dev/null -H 'Origin: https://jaini.shallweai.com' https://web-production-31034.up.railway.app/health | grep -i access-control-allow-origin`
  and the same with `Origin: https://jain.swapncore.com`.
- Rollback: revert the merge commit and push (about 3 minutes). Safe at any time.

### Step 2. Publish the new site (new domain goes live)
- `cd /Users/swapn/JainYuka/jain_dom`. The branch already contains the placeholder repo's history merged
  in, so this is a plain fast-forward:
  `git push https://github.com/jayneelv68/jaini-web.git domain-shallweai:main`
  (CNAME in the branch is `jaini.shallweai.com`; nothing else to change). If git reports non-fast-forward,
  someone changed the placeholder: `git fetch https://github.com/jayneelv68/jaini-web.git main && git merge -s ours FETCH_HEAD` and push again.
- Pages deploys in about 1 minute. Confirm `gh api repos/jayneelv68/jaini-web/pages --jq .cname` is still `jaini.shallweai.com`.
- Verify: site loads at `https://jaini.shallweai.com/`, a scan works (network tab: API calls succeed, no CORS error),
  `/sitemap.xml`, `/robots.txt`, `/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json`,
  `/app-config.json` all return 200; canonical in page source is the new host.
- Rollback: `git push --force https://github.com/jayneelv68/jaini-web.git b10f4bb:main` restores the placeholder
  (b10f4bb is the placeholder commit). The old domain is untouched at this point, so users are unaffected.

### Step 3. Turn the old domain into the redirect (swapncore/jain main)
Zero gap: same repo, same CNAME, one commit swaps the content. Run when Step 2 is verified.
```
git clone https://github.com/swapncore/jain.git /tmp/jain-old && cd /tmp/jain-old
git rm -rq . && git clean -fdxq            # remove every tracked site file (history keeps them)
rsync -a --exclude .git /Users/swapn/JainYuka/jain_redirect/ ./
cat CNAME                                   # must print: jain.swapncore.com
git add -A && git commit -m "Replace site with redirect to jaini.shallweai.com"
git push origin HEAD:main
```
- Verify (after about 1 minute): `curl -s https://jain.swapncore.com/ | grep -c jaini.shallweai.com`;
  open `https://jain.swapncore.com/?b=5000159459228&p=temple_mode` in a browser and confirm it lands on
  `https://jaini.shallweai.com/?b=5000159459228&p=temple_mode` with the product result;
  `curl -s https://jain.swapncore.com/app-config.json`, `/.well-known/apple-app-site-association`,
  `/.well-known/assetlinks.json`, `/logo.png` return the real files (not HTML).
- Rollback: `git revert <that commit> && git push origin HEAD:main` in `/tmp/jain-old` restores the old site
  (and its old CNAME file). The old site's `CACHE_NAME` is still v22; browsers keep working.
- The admin dashboard that lived at `jain.swapncore.com/dashboard/` now redirects to
  `jaini.shallweai.com/dashboard/` (same code; admin key is in sessionStorage per origin, so re-enter it).

### Step 4. Flip env vars on Railway (after Firebase and Resend are ready, and Steps 2-3 verified)
Set, then redeploy/restart:
- `SIGNIN_CONTINUE_URL=https://jaini.shallweai.com/`
- `FROM_EMAIL=Jaini <notifications@shallweai.com>`
- If set today, also update `VERIFICATION_FROM` and `VERIFICATION_REPLY_TO` to the shallweai.com addresses
  (for example `verify@shallweai.com`).
- Not needed: `PUBLIC_BASE_URL` (that is the API's own Railway host, unchanged); `ALLOWED_ORIGINS` (both
  origins are built in); `REPLY_TO_EMAIL` (defaults to `hello@shallweai.com`).
- Verify: request a sign-in email from the website: it arrives from `notifications@shallweai.com`, not in
  spam (check headers: `dkim=pass`, `dmarc=pass`), its button URL goes through `jaini-web.firebaseapp.com/__/auth/action`
  and, once followed, lands on `https://jaini.shallweai.com/?...oobCode=...` and signs in.
- Rollback (instant, no deploy of code): set the two vars back to
  `https://jain.swapncore.com/` and `Jaini <notifications@jain.swapncore.com>` (or delete them; those are the code defaults).

### Step 5. Ship the app build
- Merge `app_dom` (`domain-shallweai`) to `swapncore/JainiApp` main. It does NOT bump the build number:
  bump `buildNumber` (currently 29) when you cut the release.
- `ios/` and `android/` are generated and were not touched. **The associated-domains entitlement
  (`applinks:jaini.shallweai.com` plus the old one) and the Android intent filters only change by
  regenerating native projects**: `npx expo prebuild` (or let EAS/your normal flow do it), then archive in Xcode
  and upload to TestFlight. Verify in the archive's entitlements that both `applinks:` entries are present.
- Preconditions: Steps 2 and 3 done (the app fetches `https://jaini.shallweai.com/app-config.json`; its AASA must be live
  on the new host BEFORE the build reaches users) and Firebase authorizes the new host (the app's fallback
  sign-in path uses it).
- Rollback: do not release the build / expire it in TestFlight. Installed old builds are unaffected (they keep
  working through the old host, see section 3).

### Step 6. Verify end to end
Browser and curl:
1. Old shared link keeps its query: `curl -sI https://jain.swapncore.com/?b=5000159459228&p=temple_mode` is 200 (HTML),
   and in a browser it ends on `https://jaini.shallweai.com/?b=5000159459228&p=temple_mode`.
2. Old sign-in link shape: open `https://jain.swapncore.com/?apiKey=x&oobCode=y&mode=signIn&lang=en` and confirm the
   new host keeps the whole query.
3. Universal links: `curl -s https://jaini.shallweai.com/.well-known/apple-app-site-association` and the same on
   `jain.swapncore.com` are valid JSON with `XVD66LAV3K.com.swapncore.jaini`; Apple's CDN view:
   `curl -s https://app-site-association.cdn-apple.com/a/v1/jaini.shallweai.com` (may lag a few hours).
   On a device with the NEW build: tap a link on `jaini.shallweai.com` in Notes/Messages, it opens the app; same for the old host.
4. Email sign-in link from the app opens the app (new build, iPhone): request a link in the app, tap it in Mail.
   Old builds: the link opens Safari, the website offers the handoff to `jaini://auth` (src/applink.js).
5. A sign-in email arrives from `notifications@shallweai.com`, and every link in it (button, footer, logo)
   is on `jaini.shallweai.com` (view source of the message). `Reply-To` is `hello@shallweai.com`.
6. CORS from the new origin: the website scan works on `jaini.shallweai.com`; preflight check:
   `curl -s -D- -o /dev/null -X OPTIONS -H 'Origin: https://jaini.shallweai.com' -H 'Access-Control-Request-Method: POST' https://web-production-31034.up.railway.app/v1/verdict | grep -i allow-origin`.
7. Sitemap/canonical: `curl -s https://jaini.shallweai.com/sitemap.xml | grep -c shallweai`, view-source canonical/og on `/`,
   `/privacy.html`; submit the sitemap in Google Search Console for the new host. `curl -s https://jaini.shallweai.com/robots.txt`.
8. Service worker: on a browser that used the old site, `https://jain.swapncore.com/sw.js` serves the retiring worker; devtools
   shows the old worker gone and caches empty after one visit.
9. Mail DNS: `dig +short TXT shallweai.com` shows exactly ONE `v=spf1`; `dig +short TXT _dmarc.shallweai.com`.

### Step 7. Keep the redirect
Keep `swapncore/jain` (redirect) and the `jain.swapncore.com` DNS record for at least 12 months, longer if
analytics (the new site's, or Railway logs of `Origin`/`Referer: jain.swapncore.com`) still show traffic.
Keep `jain.swapncore.com` in Firebase Authorized domains and the old AASA/assetlinks files for as long as
older app builds are in use. Keep `app-config.json` on the old host identical to the new site's (old builds read the old host):
whenever you edit `apiBase`, `minSupportedVersion` or `message` in `jain_dom/app-config.json`, make the same change in the old repo.

---------------------------------------------------------------------------------------------

## 3. Things that behave differently, by design

- **Per-origin browser data does not follow users.** The website's saved history, favourites, consent choice, anonymous
  client id and Firebase sign-in live in `localStorage`/IndexedDB of `jain.swapncore.com`. On the new origin users start
  empty, are signed out of the website and are asked for consent again. The app is unaffected. (If this matters, a one-off
  hand-over from the old origin to the new one would be a separate piece of work; not included.)
- **Old app builds** only know the old host: they fetch `https://jain.swapncore.com/app-config.json` (served by the redirect
  repo), their universal links work through the old host's AASA, and their API calls go to the unchanged Railway host.
  Links on the NEW host open in Safari (not the app) for users who have not updated; the website's sign-in handoff covers iPhone email links.
- **New app builds** generate share links, legal-page links, remote-config fetches and fallback sign-in continue URLs on the
  new host, and accept incoming links from both hosts.
- **Redirect type.** GitHub Pages cannot send HTTP 301. The redirect is JS `location.replace` plus a `<noscript>` meta
  refresh. Link previews of old links (WhatsApp, iMessage) read static Open Graph tags that point at the new site's logo. Search
  engines treat it as a soft redirect: expect the new host to be indexed through the new sitemap, not through ranking transfer.
  A real 301 would need the old hostname behind Cloudflare Redirect Rules (with `/.well-known/*`, `/app-config.json` and `/logo.png` excluded).

---------------------------------------------------------------------------------------------

## 4. Mentions of "swapncore" that were NOT changed, and why

| Where | Mention | Why unchanged |
|---|---|---|
| web `terms.html:78` | "property of Jaini / Swapncore" | Company/operator naming. Founder decision whether the legal entity name changes (also check privacy/terms for the data controller wording). |
| app/web/backend/`shared/religions/*/branding.json` | `com.swapncore.jaini`, `com.swapncore.koshercheck`, `com.swapncore.halalscan`, `com.swapncore.sattvicscan`, `com.swapncore.swaminarayanscan` | Bundle id / Android package. Immutable once published; changing it creates a new app. |
| backend `firebase_admin_helper.py` (`_IOS_BUNDLE_ID`, `_ANDROID_PACKAGE`), app `auth.ts` iOS/android settings | `com.swapncore.jaini` | Same identifiers. |
| web `.well-known/apple-app-site-association`, `assetlinks.json` (and the redirect copies) | `XVD66LAV3K.com.swapncore.jaini` | App identity, not a host. |
| web `app.js:951`, `howitworks/disclaimer/terms/privacy/modes/404.html` | `play.google.com/store/apps/details?id=com.swapncore.jaini` | Play package id. |
| app `apiBase.ts` `ALLOWED_HOST_SUFFIXES` | `swapncore.com` (kept) plus `shallweai.com` (added) | Allowlist: old kept, new added. |
| app `src/config/__tests__/remoteConfig.test.js` | `swapncore.com`, `api.swapncore.com`, `evil-swapncore.com`, `notswapncore.com`, `*.swapncore.com` fixtures | Host-validation test cases; `swapncore.com` is still allowed. New cases for `shallweai.com` were added. |
| app `webHosts.ts` (`LEGACY_WEB_HOST`), `app.json` (second applinks / intent host), backend `settings.py` (`OLD_WEB_ORIGIN`), `email_service.py` `OLD_FROM_EMAIL`, `firebase_admin_helper.py` `OLD_CONTINUE_URL`, web `lib/share.js` (`OLD_ORIGIN`) | `jain.swapncore.com` | Deliberately kept: alias must keep working; defaults stay until env flip. |
| backend `docs/RUNBOOK.md`, `docs/CLOUDFLARE_TUNNEL.md`, `scripts/cloudflare_tunnel_named.sh`, `terminal2.sh`, `terminal3_verify.sh` | `api.swapncore.com` | Legacy Cloudflare-tunnel API hostname (production API is the Railway host). Not part of the Jaini web move; the founder decides if the API ever gets a shallweai.com name. |
| backend/app/web READMEs, `NEW_SYSTEM_SETUP.md`, `.github/workflows/tests.yml` | `github.com/swapncore/...`, `swapncore/compliance_core`, `swapncore/JainiApp` | GitHub organisation/repo names. Only the web repo moved to `jayneelv68/jaini-web`. |
| backend `sync.sh` and `scripts/*` | none left except the above | Updated (user agents, sender URL). |
| Outside the three repos, not touched: `/Users/swapn/JainYuka/ESTATE.md`, `README.md` (top level), `Jaini_Financial_Plan.md`/`.xlsx`, `Jaini_Marketing_Plan_March_2026.docx`, `jaini-growth-email/` | `jain.swapncore.com`, `jaini.swapncore.com`, `digest@jaini.swapncore.com`, `https://jain.swapncore.com/?unsub=preview` | Not part of the three repos. `jaini-growth-email` has a digest sender and an unsubscribe link; update it before it is used. The marketing plan and any printed or shared material (QR codes, social bios, store listings, business cards) should be re-checked: old links keep working through the redirect, QR codes that encode the old URL still resolve. |
