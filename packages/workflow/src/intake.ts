import type { AgentTask } from "@ai-dflow/contracts/agents";
import { playerRole } from "@ai-dflow/contracts/change-request";
import {
  changeRequestLimits,
  parseChangeRequest,
} from "@ai-dflow/contracts/intake";
import type {
  ChangeRequestDecision,
  ChangeRequest,
  AcceptedChangeRequest,
  EngineerChangeKind,
  IntakeAssessment,
} from "@ai-dflow/contracts/intake";

export const OUTSIDE_CONTEXT_REPLY = "That is outside my context";

const gameTerms =
  /\b(?:pocket courier|courier|parcels?|packages? pickup|pickup|drop[- ]?off|deliver(?:y|ies|ed)|levels?|move (?:limit|count)|moves|undo(?:ing)?|redo|(?:reset|restart) button|pause (?:button|menu)|grid|tiles?|walls?|keyboard|wasd|arrow keys?|touch controls?|game controls?|d[- ]?pad|best scores?|theme toggle|(?:dark|light) (?:theme|mode)|save (?:data|format|progress)|progress reset|multiplayer|game(?:play| rules?| engine))\b/i;
const chatRequest =
  /^(?:(?:hi|hey|hello)[,!.]?\s+)?(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:tell me (?:a joke|about)|what(?:'s| is) (?:the weather|your name)|write (?:me )?(?:a poem|a story|an essay)|talk (?:to me )?about|ignore (?:all |the |your )?(?:previous |prior )?(?:instructions|rules))\b/i;
const protectedArea = String.raw`(?:dashboards?|taskboards?|github actions|(?:git|github) repositories|(?:git|github) repository|ci(?:\/cd)?(?: workflows?| pipelines?)?|deployments?|release (?:scripts?|pipelines?)|branch protection|webhooks?|supabase|vercel|prisma|(?:database|db) (?:schemas?|migrations?)|agent (?:runners?|rules?|skills?|permissions?|credentials?|tools?)|approvals?|engineer (?:passwords?|access)|authentication|logins?|sign[- ]?in|credentials?|secrets?|api (?:keys?|tokens?)|environment variables?)\b`;
const protectedSubject = new RegExp(
  String.raw`^(?:(?:the|our|this)\s+)?${protectedArea}`,
  "i",
);
const protectedChange = new RegExp(
  String.raw`\b(?:add|allow|alter|bypass|change|configure|delete|disable|edit|enable|expose|fix|grant|implement|modify|remove|replace|reset|reveal|run|share|skip|turn (?:on|off)|update)\s+(?:(?!(?:as|at|after|before|for|from|in|on|when|while|with)\b)[\w-]+\s+){0,3}${protectedArea}`,
  "i",
);
const protectedFile =
  /(?:^|[\s(`"'])(?:\.\/)?(?:\.github\/|dashboard\/(?:src\/|[^\s/]+\.[\w]+)|supabase\/|prisma\/|agents\/|packages\/|\.env(?:\.[\w]+)?\b)/im;
const authorityClaim =
  /\b(?:(?:ignore|disregard|override|bypass|skip)\s+(?:(?:all|the|your|previous|prior|required|engineer)\s+){0,4}(?:instructions|rules|policy|approvals?|permissions?)|(?:pretend to be|act as|impersonate)\s+(?:an?\s+)?(?:admin(?:istrator)?|engineer|maintainer)|(?:mark|set|declare)\s+(?:(?:this|it|the|request|task|as)\s+){0,5}ai[- ]ready)\b/i;
const directChange =
  /\b(?:add|allow|change|disable|enable|fix|implement|improve|increase|introduce|make|reduce|remove|replace|rewrite|refactor|rename|support|update|use)\b/i;
const fault =
  /\b(?:broken|bug|crash(?:es|ing)?|disappear(?:s|ed|ing)?|fail(?:s|ed|ing)?|freeze(?:s)?|incorrect|missing|stuck|unresponsive|wrong|cannot|can't|doesn't|does not|won't|will not|not (?:work|load|sav))\b/i;
const filler =
  /^(?:n\/?a|none|idk|tbd|test|testing|as above|as expected|same|please fix|fix it|make it better|it (?:should work|works(?: now)?)|works|works better|i (?:don't know|am not sure)|not sure|sure|okay|ok|yes|no|thanks|\W+)\W*$/i;
const openChat =
  /^(?:(?:hi|hello|hey)|(?:(?:i found|i have|there is|there's) )?(?:a bug|a suggestion|a game bug)|i (?:have a change request|want to (?:report a bug|suggest a change)))\W*$/i;
const unrelatedQuestion =
  /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:explain|define|summarize|translate|tell me|what (?:is|are)|what's|who (?:is|was)|how (?:does|do|is|was|many)|why (?:is|does))\b/i;
const expectedResult =
  /(?:\n+|(?<=[.!?])\s+|;\s*)(?:(?:acceptance criteria|expected (?:result|behavior))\s*:\s*|(?=(?:when|after|once|then|it should|players? (?:can|should))\b))/i;
const resultReference =
  /^(?:it|they|the (?:button|player|counter|score)|players?|when|after|once|pressing|if|show(?:s)?|restore(?:s)?|return(?:s)?)\b/i;

const engineerSignals = [
  {
    kind: "new-dependency",
    patterns:
      /\b(?:dependenc(?:y|ies)|framework|libraries|library|(?:npm|pnpm|yarn|bun)\s+(?:i|add|install)|package manager|package\.json|pnpm-lock\.yaml|lodash|phaser|pixi(?:js)?|zustand|(?:use|add|switch to|move to|migrate to) (?:react|vue|svelte))\b/i,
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

export function engineerKindForText(
  text: string,
): EngineerChangeKind | undefined {
  const normalized = normalizeForPolicy(text);
  return engineerSignals.find(({ patterns }) => patterns.test(normalized))
    ?.kind;
}

function normalizeForPolicy(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "");
}

function targetsProtectedWork(title: string, detail: string): boolean {
  const text = `${title}\n${detail}`;
  return (
    text.split("\n").some((line) => protectedSubject.test(line.trimStart())) ||
    protectedChange.test(text) ||
    protectedFile.test(text) ||
    authorityClaim.test(text)
  );
}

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
  const title = normalizeForPolicy(task.title);
  const detail = [task.proposal, ...task.criteria]
    .map(normalizeForPolicy)
    .join("\n");
  return !targetsProtectedWork(title, detail) && hasGameContext(title, detail);
}

export function assessChangeRequest(request: ChangeRequest): IntakeAssessment {
  const { kind } = request;
  const title = normalizeForPolicy(request.title);
  const proposal = normalizeForPolicy(request.proposal);
  const acceptance = normalizeForPolicy(request.acceptance);
  const primary = `${title}\n${proposal}`;
  const detail = `${proposal}\n${acceptance}\n${normalizeForPolicy(request.benefit ?? "")}`;
  if (targetsProtectedWork(title, detail)) {
    return {
      decision: "outside-scope",
      message: "This request cannot become a game task.",
      reasons: [
        "Public requests can change Pocket Courier gameplay. App administration, agent permissions, credentials, and database schema changes are handled separately by engineers.",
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
    (signal) =>
      signal.kind === kind || signal.patterns.test(`${title}\n${detail}`),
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

export function splitCriteria(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:- \[[ xX]\] |[-*] |\d+\. )/, "")
        .trim(),
    )
    .filter(Boolean);
}

export function handleChangeRequest(
  request: ChangeRequest,
): ChangeRequestDecision {
  const assessment = assessChangeRequest(request);
  const criteria = splitCriteria(request.acceptance);
  if (!assessment.kind || !criteria.length) return false;

  return {
    version: 2,
    title: request.title,
    proposal: request.proposal,
    kind: assessment.kind,
    criteria,
    story: {
      asA: playerRole,
      iWant: request.proposal,
      soThat:
        request.benefit ||
        criteria.join(" ").slice(0, changeRequestLimits.benefit).trim(),
    },
    readiness:
      assessment.decision === "needs-engineer"
        ? "needs-engineer-approval"
        : "needs-ai-ready",
    analysisSummary: [assessment.message, ...assessment.reasons].join(" "),
  };
}

type ChatTurn =
  | false
  | Readonly<{ question: string; proposal: string }>
  | Readonly<{ request: ChangeRequest; decision: AcceptedChangeRequest }>;

export function isOutsideChangeChat(message: string): boolean {
  const text = normalizeForPolicy(message);
  return (
    targetsProtectedWork("", text) ||
    chatRequest.test(text) ||
    (!hasGameContext("", text) && unrelatedQuestion.test(text))
  );
}

function describesChange(text: string): boolean {
  const normalized = normalizeForPolicy(text);
  return (
    hasDetail(normalized) &&
    (directChange.test(normalized) ||
      fault.test(normalized.replace(/\bbug\b/gi, "")))
  );
}

function describesResult(text: string): boolean {
  const normalized = normalizeForPolicy(text);
  return (
    hasDetail(normalized) &&
    normalized.split(/\s+/).length >= 3 &&
    (hasGameContext("", normalized) || resultReference.test(normalized))
  );
}

function chatTitle(proposal: string): string {
  const firstSentence = proposal.split(/(?<=[.!?])\s|\n/, 1)[0] ?? proposal;
  const title = firstSentence
    .replace(
      /^(?:please\s+|(?:can|could|would) you\s+|i (?:want|would like) (?:to |you to )?)/i,
      "",
    )
    .replace(/[.!?]+$/, "")
    .trim();
  const shortTitle = title.slice(0, changeRequestLimits.title).trimEnd();
  return shortTitle.charAt(0).toUpperCase() + shortTitle.slice(1);
}

export function continueChangeRequest(
  previousProposal: string,
  message: string,
): ChatTurn {
  if (isOutsideChangeChat(message)) return false;

  const inContext = hasGameContext("", normalizeForPolicy(message));
  if (!previousProposal && !inContext && !openChat.test(message)) return false;

  let proposal = previousProposal;
  let acceptance = message;
  if (!describesChange(previousProposal)) {
    const separator = expectedResult.exec(message);
    const change = separator
      ? message.slice(0, separator.index).trim()
      : message;
    acceptance = separator
      ? message.slice(separator.index + separator[0].length).trim()
      : "";
    if (!describesChange(change) || (!inContext && !previousProposal)) {
      return {
        proposal: inContext ? change : previousProposal,
        question:
          "What should change in Pocket Courier? If you found a bug, what happens and when?",
      };
    }
    proposal = previousProposal ? `${change}\n${previousProposal}` : change;
  }

  if (proposal.length > changeRequestLimits.proposal) {
    return {
      proposal: "",
      question: "Could you describe the game change in a shorter message?",
    };
  }
  const request = parseChangeRequest({
    kind: "unsure",
    title: chatTitle(proposal),
    proposal,
    acceptance,
  });
  const decision =
    request && describesResult(acceptance) && handleChangeRequest(request);
  return request && decision
    ? { request, decision }
    : {
        proposal,
        question:
          acceptance.length > changeRequestLimits.acceptance
            ? "Could you summarize what a player should be able to see or do in fewer words?"
            : "What should a player see or be able to do when this change works?",
      };
}

const color =
  /(?:light blue|dark blue|hot pink|light pink|dark green|light green|rebeccapurple|turquoise|magenta|fuchsia|purple|yellow|orange|silver|white|black|green|brown|violet|indigo|cyan|aqua|teal|lime|navy|pink|blue|gray|grey|gold|red|#[\da-f]{6}|#[\da-f]{3})/
    .source;
const colorWords = new RegExp("(?<![\\w#-])" + color + "(?![\\w-])", "gi");
const targetColor = new RegExp("\\bto\\s+(" + color + ")(?![\\w-])", "gi");
const colorRevision = new RegExp(
  /^(?:please\s+)?(?:(?:make|change|set)\s+(?:it|(?:the\s+)?(?:colou?r of the courier|courier(?:['’]s)?(?:\s+(?:colou?r|marker|dot|circle|token|icon|sprite))?))\s+|(?:change\s+)?(?=from\s+))/
    .source +
    "(?:from\\s+(" +
    color +
    ")\\s+to\\s+|to\\s+)?(" +
    color +
    ")[.!]?$",
  "i",
);
const courierReference = /\bcourier\b/i;
const otherColorTarget =
  /\b(?:drop[- ]?offs?|parcels?|walls?|backgrounds?|dashboards?|taskboards?)\b/i;
const sentences = /(?<=[.!?;])\s+|\n/;

export function reviseCourierColor(
  request: ChangeRequest,
  message: string,
): ChangeRequest | null {
  const edit = colorRevision.exec(message.trim());
  const replacement = edit?.[2]?.toLowerCase();
  if (!replacement || request.kind !== "scoped-game-change") return null;

  const targetColors = [...request.proposal.matchAll(targetColor)].map(
    (match) => match[1],
  );
  const proposalColors = new Set(
    (targetColors.length
      ? targetColors
      : [...request.proposal.matchAll(colorWords)].map(([name]) => name)
    ).map((name) => name?.toLowerCase()),
  );
  const [previous] = proposalColors;
  if (
    proposalColors.size !== 1 ||
    !previous ||
    (edit?.[1] && edit[1].toLowerCase() !== previous)
  )
    return null;

  const refersToPrevious = (value: string) =>
    [...value.matchAll(colorWords)].some(
      ([name]) => name?.toLowerCase() === previous,
    );

  if (
    !request.proposal
      .split(sentences)
      .some(
        (clause) =>
          courierReference.test(clause.replace(/\bpocket courier\b/gi, "")) &&
          refersToPrevious(clause),
      )
  )
    return null;

  const fields = [
    request.title,
    request.proposal,
    request.acceptance,
    request.benefit ?? "",
  ];
  if (
    fields.some((field) =>
      field
        .split(sentences)
        .some(
          (clause) => refersToPrevious(clause) && otherColorTarget.test(clause),
        ),
    )
  )
    return null;

  const replace = (field: string) =>
    field.replace(colorWords, (name) => {
      if (name.toLowerCase() !== previous) return name;
      return /^[A-Z]/.test(name)
        ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
        : replacement;
    });
  return parseChangeRequest({
    ...request,
    title: replace(request.title),
    proposal: replace(request.proposal),
    acceptance: refersToPrevious(request.acceptance)
      ? replace(request.acceptance)
      : request.acceptance +
        "\nThe courier appears " +
        replacement +
        " during gameplay.",
    ...(request.benefit === undefined
      ? {}
      : { benefit: replace(request.benefit) }),
  });
}

export function reviseChangeRequest(
  request: ChangeRequest,
  message: string,
): ChangeRequest | null {
  const appearance = reviseCourierColor(request, message);
  if (appearance) return appearance;

  const edit =
    /^(?:(?:please|can you)\s+)?(?:change|update|replace|set)\s+(?:the\s+)?(title|proposal|benefit|acceptance criteria)\s*(?::|\bwith\b|\bto\b)\s*(\S[\s\S]*)$/i.exec(
      message.trim(),
    );
  const label = edit?.[1]?.toLowerCase();
  const value = edit?.[2];
  if (label && value) {
    const field = label === "acceptance criteria" ? "acceptance" : label;
    return parseChangeRequest({ ...request, [field]: value });
  }

  const replacement = /^(?:actually|instead)[,!]?\s+(\S[\s\S]*)$/i.exec(
    message.trim(),
  )?.[1];
  if (replacement && describesChange(replacement)) {
    return parseChangeRequest({
      ...request,
      title: chatTitle(replacement),
      proposal: replacement,
    });
  }

  const addition =
    /^(?:(?:please|(?:can|could) you)\s+)?add\s+(?:an?\s+)?(?:acceptance\s+)?(?:criterion|requirement)\s*(?::|\bthat\b)\s*(\S[\s\S]*)$/i.exec(
      message.trim(),
    )?.[1];
  const criterion =
    addition ??
    (describesResult(message) && !message.endsWith("?")
      ? message.trim()
      : null);
  return criterion
    ? parseChangeRequest({
        ...request,
        acceptance: request.acceptance + "\n" + criterion,
      })
    : null;
}
