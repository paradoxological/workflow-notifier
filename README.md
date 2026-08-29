# PCO Workflow Status Notifier

Google Apps Script that pulls Planning Center Online (PCO) People workflows and posts a daily digest to Google Chat.

Built for Harvest Plains Church.

## What it does

Each run of `notifyWorkflowStatus()`:

1. Lists all PCO People workflows and their steps
2. Collects active workflow cards (skips completed, removed, and snoozed)
3. Flags cards that are overdue or have sat in a step for 7+ days
4. Posts a formatted digest to a Google Chat space via webhook

Example digest:

```
📋 PCO Workflow Daily Digest — August 28, 2026

📂 New Guest Follow-Up (3 cards)
  📌 Contacted — 2 card(s)
      • Jane Doe · 👤 John Smith · 9d in step ⚠️ OVERDUE
      • Alex Lee · 👤 Unassigned · 2d in step
  📌 Assigned Host — 1 card(s)
      • Sam Rivera · 👤 Maria Garcia · 4d in step
```

## Setup

### 1. Create the Apps Script project

1. Go to [script.google.com](https://script.google.com) and create a **new standalone project**.
2. Replace the contents of `Code.gs` with [`WorkflowNotifier.gs`](./WorkflowNotifier.gs).

### 2. Add Script Properties

In **Project Settings → Script Properties**, add:

| Property | Value |
|---|---|
| `PCO_CLIENT_ID` | Planning Center app client ID |
| `PCO_CLIENT_SECRET` | Planning Center app client secret |
| `GCHAT_WEBHOOK_URL` | Google Chat incoming webhook URL |

Create a PCO personal access app at [api.planningcenteronline.com](https://api.planningcenteronline.com). Create the Chat webhook from the space’s **Apps & integrations → Webhooks** menu.

### 3. Authorize and schedule

1. Run `notifyWorkflowStatus()` once manually to grant OAuth / script permissions.
2. Add a **time-driven trigger** on `notifyWorkflowStatus()` (daily is typical).

## Configuration

Edit these constants at the top of `WorkflowNotifier.gs`:

| Constant | Default | Meaning |
|---|---|---|
| `STALE_THRESHOLD_DAYS` | `7` | Days in a step before a card is flagged as stale |
| `ONLY_REPORT_STALE` | `false` | If `true`, only steps with stale/overdue cards appear in the digest |

## Debugging

Run `debugWorkflowCards()` from the Apps Script editor to log workflows, steps, and a sample card payload to the execution log. It is safe to leave in the project; it only runs when triggered manually.

## Notes

- Auth uses PCO Personal Access Token Basic auth (`client_id:client_secret`).
- API calls use exponential backoff on `429` and `5xx` responses.
- Secrets live only in Apps Script Script Properties — do not commit them to this repo.
