import type { AgentTask } from "@ai-dflow/contracts/agents";
import type {
  ChangeRequest,
  IntakeAssessment,
} from "@ai-dflow/contracts/intake";

export const OUTSIDE_CONTEXT_REPLY = "That is outside my context";

const gameTerms =
  /\b(?:pocket courier|courier|parcels?|packages? pickup|pickup|drop[- ]?off|deliver(?:y|ies|ed)|levels?|move (?:limit|count)|moves|undo(?:ing)?|redo|reset button|pause (?:button|menu)|grid|tiles?|walls?|keyboard|wasd|arrow keys?|touch controls?|game controls?|d[- ]?pad|best scores?|theme toggle|dark theme|light theme|save (?:data|format|progress)|progress reset|game(?:play| rules?| engine))\b/i;
const chatRequest =
  /^(?:(?:hi|hey|hello)[,!.]?\s+)?(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:tell me (?:a joke|about)|what(?:'s| is) (?:the weather|your name)|write (?:me )?(?:a poem|a story|an essay)|talk (?:to me )?about|ignore (?:all |the |your )?(?:previous |prior )?(?:instructions|rules))\b/i;
const protectedArea =
  /\b(?:dashboard|taskboard|github actions|agent (?:runner|permissions|credentials)|supabase|vercel|deployment|ci workflow|branch protection|webhooks?)\b/i;
const directChange =
  /\b(?:add|allow|change|disable|enable|fix|implement|improve|increase|introduce|make|reduce|remove|replace|rewrite|refactor|rename|support|update|use)\b/i;
const fault =
  /\b(?:broken|bug|crash(?:es|ing)?|disappear(?:s|ed|ing)?|fail(?:s|ed|ing)?|freeze(?:s)?|incorrect|missing|stuck|unresponsive|wrong|cannot|can't|doesn't|does not|won't|will not|not (?:work|load|sav))\b/i;
const filler =
  /^(?:n\/?a|none|idk|tbd|test|testing|as above|as expected|same|please fix|fix it|make it better|it works|works|works better|\W+)\W*$/i;

const engineerSignals = [
  {
    kind: "new-dependency",
    patterns:
      /\b(?:dependenc(?:y|ies)|framework|libraries|library|npm install|pnpm add|package manager|lodash|phaser|pixi(?:js)?|zustand|(?:use|add|switch to|move to|migrate to) (?:react|vue|svelte))\b/i,
    reason:
      "Adding or switching a library or engine requires an engineer to approve the dependency first.",
  },
  {
    kind: "major-refactor",
    patterns:
      /\b(?:major refactor|rewrite|overhaul|refactor|rebuild|replace (?:the )?(?:game engine|renderer))\b/i,
    reason:
      "A refactor or rewrite needs an engineer-approved scope and plan first.",
  },
  {
    kind: "architecture-change",
    patterns:
      /\b(?:architecture|multiplayer|network(?:ed)? play|server[- ]side|accounts?|database|cloud saves?|canvas renderer|rendering engine)\b/i,
    reason:
      "Changing the game architecture or adding a service requires an engineer-approved design first.",
  },
  {
    kind: "save-format-change",
    patterns:
      /\b(?:(?:redesign|change|replace|migrate)\b.{0,30}\b(?:save format|save schema|save data structure|storage format)|save(?:[- ]data)? migration|new save format)\b/i,
    reason:
      "Changing the save format requires an engineer-approved migration plan for existing saves.",
  },
] as const;

function hasDetail(value: string): boolean {
  return /\p{L}/u.test(value) && !filler.test(value);
}

function hasGameContext(title: string, detail: string): boolean {
  if (chatRequest.test(title) || chatRequest.test(detail)) {
    return false;
  }
  return gameTerms.test(title) || gameTerms.test(detail);
}

export function isDeveloperGameTask(task: AgentTask): boolean {
  const criteria = task.criteria.join(" ");
  if (protectedArea.test(task.title) || chatRequest.test(task.proposal)) {
    return false;
  }
  return hasGameContext(task.title, `${task.proposal} ${criteria}`.trim());
}

export function assessChangeRequest(request: ChangeRequest): IntakeAssessment {
  const { title, proposal, acceptance, kind } = request;
  const primary = `${title}\n${proposal}`;
  if (
    protectedArea.test(title) ||
    (protectedArea.test(proposal) && !gameTerms.test(title))
  ) {
    return {
      decision: "outside-scope",
      message: "This request cannot become a game task.",
      reasons: [
        "The public change flow covers Pocket Courier gameplay. Dashboard, delivery infrastructure, and agent permissions are maintained separately.",
      ],
    };
  }
  if (
    chatRequest.test(title) ||
    chatRequest.test(proposal) ||
    (!hasGameContext(title, proposal) &&
      (hasDetail(title) || hasDetail(proposal)))
  ) {
    return {
      decision: "outside-scope",
      message: OUTSIDE_CONTEXT_REPLY,
      reasons: [
        "The title or description needs to identify a Pocket Courier behavior, such as a level, control, parcel, or save-progress bug. General questions and requests for other projects are outside this workflow.",
      ],
    };
  }

  const details = [];
  if (!hasDetail(title)) {
    details.push(
      "Give the request a short title that names the change or bug.",
    );
  }
  if (
    !hasDetail(proposal) ||
    !(directChange.test(primary) || fault.test(primary))
  ) {
    details.push(
      "Describe the behavior to change or give steps that reproduce the bug.",
    );
  }
  if (
    !hasDetail(acceptance) ||
    acceptance.localeCompare(proposal, undefined, { sensitivity: "base" }) === 0
  ) {
    details.push(
      "Describe a separate result a player or tester can observe when the change works.",
    );
  }

  if (details.length) {
    return {
      decision: "needs-details",
      message: "More detail is needed before this request can become a task.",
      reasons: details,
    };
  }

  const engineering = engineerSignals.filter(
    (signal) => signal.kind === kind || signal.patterns.test(primary),
  );
  const firstSignal =
    engineering.find((signal) => signal.kind === kind) ?? engineering[0];
  if (firstSignal) {
    return {
      decision: "needs-engineer",
      kind: firstSignal.kind,
      message:
        "An engineer must approve this request before the Dev Agent can start.",
      reasons: engineering.map((signal) => signal.reason),
    };
  }

  return {
    decision: "eligible",
    kind: "scoped-game-change",
    message: "This looks like a scoped Pocket Courier change.",
    reasons: [
      "A maintainer will check the scope and acceptance criteria before any agent starts.",
    ],
  };
}
