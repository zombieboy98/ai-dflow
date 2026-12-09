type CourierColorCheck = "gameplay" | "ui";

export function courierColorCheck(criterion: string): CourierColorCheck | null {
  const text = criterion.trim().replace(/[.!]$/, "").toLowerCase();
  if (
    /^(?:the )?courier(?: sprite(?:\/appearance)?| appearance)? (?:is|appears) pink(?: in gameplay)?$/.test(
      text,
    )
  )
    return "gameplay";
  return text === "any courier references shown in ui match the new pink color"
    ? "ui"
    : null;
}

export function acceptancePlan(criteria: readonly string[]) {
  return criteria.map((criterion, index) => ({
    criterion,
    number: index + 1,
    check: courierColorCheck(criterion),
  }));
}
