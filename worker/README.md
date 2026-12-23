# poe-news-clock

Cloudflare Worker on a 5-minute Cron Trigger that calls GitHub's `workflow_dispatch` API for the `news-notifications.yml` workflow, giving the notifier a reliable external clock.

## Setup

```sh
cd worker
npm install
npx wrangler login
```

Create a fine-grained GitHub personal access token scoped to only the `SteliosGee/poe-app` repository with **Actions: read and write** permission.

```sh
npx wrangler secret put GITHUB_TOKEN
npx wrangler deploy
```

Verify:

```sh
npx wrangler tail
gh run list -R SteliosGee/poe-app
```
