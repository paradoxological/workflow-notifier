// ============================================================
// PCO Workflow Status Notifier — Harvest Plains Church
//
// Queries Planning Center People workflows and posts a daily
// digest to Google Chat via webhook.
//
// SETUP:
//   1. Go to script.google.com — create a NEW standalone project.
//   2. Replace Code.gs contents with this entire file.
//   3. Project Settings > Script Properties — add these three:
//        PCO_CLIENT_ID     = your Planning Center app client ID
//        PCO_CLIENT_SECRET = your Planning Center app client secret
//        GCHAT_WEBHOOK_URL = your Google Chat webhook URL
//   4. Run notifyWorkflowStatus() once manually to grant auth,
//      then add a daily time-driven trigger on that function.
// ============================================================


// ─── Configuration ──────────────────────────────────────────────────────────

// Days in a step before a card is flagged as stale.
const STALE_THRESHOLD_DAYS = 7;

// true  = only include steps that have at least one stale/overdue card
// false = include all steps with active cards (stale ones are still flagged ⚠️)
const ONLY_REPORT_STALE = false;


// ─── Main Entry Point ───────────────────────────────────────────────────────

function notifyWorkflowStatus() {
  try {
    const workflows = getWorkflows();
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "MMMM d, yyyy");
    const header = `📋 PCO Workflow Daily Digest — ${today}`;

    if (!workflows.length) {
      sendToGoogleChat(`${header}\n\nNo workflows found in Planning Center.`);
      return;
    }

    let totalCards = 0;
    const sections = [];

    for (const workflow of workflows) {
      const steps = getWorkflowSteps(workflow.id);
      const stepLines = [];
      let workflowCardCount = 0;

      for (const step of steps) {
        const cards = getCardsForStep(workflow.id, step.id);
        if (!cards.length) continue;

        const staleCards = cards.filter(c => c.daysSinceLastUpdate >= STALE_THRESHOLD_DAYS || c.isOverdue);
        const reportCards = ONLY_REPORT_STALE ? staleCards : cards;
        if (ONLY_REPORT_STALE && !staleCards.length) continue;

        workflowCardCount += reportCards.length;
        stepLines.push(`  📌 ${step.name} — ${reportCards.length} card(s)`);

        for (const card of reportCards) {
          const staleBadge = card.isOverdue || card.daysSinceLastUpdate >= STALE_THRESHOLD_DAYS ? " ⚠️ OVERDUE" : "";
          const assignee = card.assigneeName ? ` · 👤 ${card.assigneeName}` : " · 👤 Unassigned";
          stepLines.push(`      • ${card.personName}${assignee} · ${card.daysSinceLastUpdate}d in step${staleBadge}`);
        }
      }

      totalCards += workflowCardCount;

      // Always include every workflow, even if it has 0 cards
      const workflowLine = `📂 ${workflow.name} (${workflowCardCount} card${workflowCardCount !== 1 ? "s" : ""})`;
      sections.push(stepLines.length ? `${workflowLine}\n${stepLines.join("\n")}` : workflowLine);
    }

    if (totalCards === 0) {
      sendToGoogleChat(`${header}\n\n${sections.join("\n")}\n\n✅ No workflow cards currently in progress.`);
    } else {
      sendToGoogleChat(`${header}\n\n${sections.join("\n\n")}`);
    }

  } catch (err) {
    Logger.log("Error in notifyWorkflowStatus: " + err.message);
    sendToGoogleChat("⚠️ PCO Workflow Notifier error: " + err.message);
  }
}


// ─── PCO API Functions ──────────────────────────────────────────────────────

function getWorkflows() {
  const results = [];
  let url = "https://api.planningcenteronline.com/people/v2/workflows?per_page=25";

  while (url) {
    const response = pcoFetch(url);
    if (!response) break;
    const json = JSON.parse(response.getContentText());
    (json.data || []).forEach(w => results.push({ id: w.id, name: w.attributes.name }));
    url = (json.links && json.links.next) ? json.links.next : null;
  }

  Logger.log("Workflows found: " + results.length);
  return results;
}

function getWorkflowSteps(workflowId) {
  const results = [];
  let url = `https://api.planningcenteronline.com/people/v2/workflows/${workflowId}/steps?per_page=25`;

  while (url) {
    const response = pcoFetch(url);
    if (!response) break;
    const json = JSON.parse(response.getContentText());
    (json.data || []).forEach(s => results.push({
      id:       s.id,
      name:     s.attributes.name,
      sequence: s.attributes.sequence
    }));
    url = (json.links && json.links.next) ? json.links.next : null;
  }

  results.sort((a, b) => a.sequence - b.sequence);
  return results;
}

function getCardsForStep(workflowId, stepId) {
  const results = [];
  let url = `https://api.planningcenteronline.com/people/v2/workflows/${workflowId}/cards?include=person,assignee&per_page=25`;

  while (url) {
    const response = pcoFetch(url);
    if (!response) break;

    const json      = JSON.parse(response.getContentText());
    const included  = json.included || [];
    const peopleMap = buildIncludedMap(included, "Person");

    (json.data || []).forEach(card => {
      const attrs = card.attributes;

      // Skip removed or completed cards
      if (attrs.removed_at || attrs.completed_at) return;
      const stage = attrs.stage || "";
      if (stage === "removed" || stage === "complete" || stage === "snoozed") return;

      // PCO uses "current_step" (not "step") in card relationships
      const cardStepId = (card.relationships && card.relationships.current_step && card.relationships.current_step.data)
        ? card.relationships.current_step.data.id : null;
      if (cardStepId !== stepId) return;

      // Person on the card
      const personRelId  = (card.relationships && card.relationships.person && card.relationships.person.data)
        ? card.relationships.person.data.id : null;
      const personRecord = personRelId ? peopleMap[personRelId] : null;
      const personName   = personRecord
        ? ((personRecord.attributes.first_name || "") + " " + (personRecord.attributes.last_name || "")).trim()
        : "(Unknown)";

      // Assignee (may be absent)
      const assigneeRelId  = (card.relationships && card.relationships.assignee && card.relationships.assignee.data)
        ? card.relationships.assignee.data.id : null;
      const assigneeRecord = assigneeRelId ? peopleMap[assigneeRelId] : null;
      const assigneeName   = assigneeRecord
        ? ((assigneeRecord.attributes.first_name || "") + " " + (assigneeRecord.attributes.last_name || "")).trim()
        : null;

      // Use moved_to_step_at for accuracy — falls back to created_at
      const movedAt             = attrs.moved_to_step_at || attrs.created_at;
      const daysSinceLastUpdate = movedAt ? daysBetween(new Date(movedAt), new Date()) : 0;

      // Carry PCO's own overdue flag through
      const isOverdue = attrs.overdue === true;

      results.push({ cardId: card.id, personName, assigneeName, daysSinceLastUpdate, isOverdue });
    });

    url = (json.links && json.links.next) ? json.links.next : null;
  }

  // Surface most stale cards first
  results.sort((a, b) => b.daysSinceLastUpdate - a.daysSinceLastUpdate);
  return results;
}


// ─── Utilities ──────────────────────────────────────────────────────────────

function buildIncludedMap(included, type) {
  const map = {};
  (included || []).forEach(item => { if (item.type === type) map[item.id] = item; });
  return map;
}

function daysBetween(dateA, dateB) {
  return Math.floor(Math.abs(dateB - dateA) / (1000 * 60 * 60 * 24));
}

function pcoFetch(url) {
  const clientId     = PropertiesService.getScriptProperties().getProperty("PCO_CLIENT_ID");
  const clientSecret = PropertiesService.getScriptProperties().getProperty("PCO_CLIENT_SECRET");
  const auth         = Utilities.base64Encode(clientId + ":" + clientSecret);

  return fetchWithRetries(url, {
    method: "get",
    headers: { Authorization: "Basic " + auth, Accept: "application/json" },
    muteHttpExceptions: true
  }, 5);
}

// Exponential backoff retry — same pattern as the Pastoral Milestone Tracker
function fetchWithRetries(url, options, maxRetries) {
  let attempt = 0;
  let waitMs  = 2000;

  while (attempt <= maxRetries) {
    const response = UrlFetchApp.fetch(url, options);
    const code     = response.getResponseCode();

    if (code >= 200 && code < 300) return response;

    if (code === 429 || (code >= 500 && code < 600)) {
      attempt++;
      if (attempt > maxRetries) {
        Logger.log("Giving up on " + url + " after " + attempt + " attempts (status " + code + ")");
        return null;
      }
      Logger.log("Retrying " + url + " in " + waitMs + "ms (attempt " + attempt + "/" + maxRetries + ")");
      Utilities.sleep(waitMs);
      waitMs *= 2;
      continue;
    }

    Logger.log("HTTP error " + code + " for " + url + ": " + response.getContentText());
    return null;
  }

  return null;
}

function sendToGoogleChat(text) {
  const url = PropertiesService.getScriptProperties().getProperty("GCHAT_WEBHOOK_URL");

  if (!url) {
    Logger.log("GCHAT_WEBHOOK_URL is not set in Script Properties.");
    return;
  }

  UrlFetchApp.fetch(url, {
    method: "POST",
    contentType: "application/json",
    payload: JSON.stringify({ text }),
    muteHttpExceptions: true
  });
}


// ─── Debug Helper (safe to leave in, won't run unless manually triggered) ───

function debugWorkflowCards() {
  const workflows = getWorkflows();
  Logger.log("Workflows: " + JSON.stringify(workflows));

  for (const workflow of workflows) {
    const steps = getWorkflowSteps(workflow.id);
    Logger.log(`\nWorkflow "${workflow.name}" has ${steps.length} steps:`);
    Logger.log(JSON.stringify(steps));

    let url = `https://api.planningcenteronline.com/people/v2/workflows/${workflow.id}/cards?include=person,assignee&per_page=25`;
    const response = pcoFetch(url);
    if (!response) {
      Logger.log("No response for cards URL: " + url);
      continue;
    }

    const json = JSON.parse(response.getContentText());
    Logger.log(`Raw cards returned: ${(json.data || []).length}`);

    if (json.data && json.data.length > 0) {
      Logger.log("First card sample: " + JSON.stringify(json.data[0]));
    } else {
      Logger.log("No cards returned from API for this workflow.");
    }
  }
}