type CourierColor = "cyan" | "pink";
type AcceptanceCheck =
  | Readonly<{ kind: "gameplay" | "ui"; color: CourierColor }>
  | Readonly<{ kind: "courier-behavior" | "courier-only" }>;

function acceptanceCheck(criterion: string): AcceptanceCheck | null {
  const text = criterion.trim().replace(/[.!]$/, "").toLowerCase();
  if (text === "no other courier behavior is changed")
    return { kind: "courier-behavior" };

  if (
    /^no other (?:character|game) visuals or mechanics (?:change|are changed)$/.test(
      text,
    )
  )
    return { kind: "courier-only" };

  const color = /\b(cyan|pink)\b/.exec(text)?.[1];
  if (color !== "cyan" && color !== "pink") return null;
  if (
    /^(?:the )?courier(?: sprite(?:\/appearance)?| appearance| marker)? (?:is displayed in|is|appears) (?:cyan|pink)(?:(?: in| during) gameplay)?$/.test(
      text,
    )
  )
    return { kind: "gameplay", color };
  if (
    /^any (?:relevant ui or sprite references for the courier also use (?:cyan|pink)|courier references shown in ui match the new (?:cyan|pink) color)$/.test(
      text,
    )
  )
    return { kind: "ui", color };
  return null;
}

export function acceptancePlan(criteria: readonly string[]) {
  return criteria.map((criterion, index) => ({
    criterion,
    number: index + 1,
    check: acceptanceCheck(criterion),
  }));
}
