export type MarkerColor = "cyan" | "pink" | "hot pink";
type GameMarker = "Courier" | "Parcel" | "Drop-off";
type AcceptanceCheck =
  | Readonly<{ kind: "gameplay"; marker: GameMarker; color: MarkerColor }>
  | Readonly<{ kind: "ui"; color: MarkerColor }>
  | Readonly<{ kind: "delivery-behavior" | "courier-only" }>;

function acceptanceCheck(criterion: string): AcceptanceCheck | null {
  const text = criterion.trim().replace(/[.!]$/, "").toLowerCase();
  if (
    text === "no other courier behavior is changed" ||
    /^(?:parcel )?pickup and delivery(?: behavior)? (?:is|are|remains?) unchanged$/.test(
      text,
    )
  )
    return { kind: "delivery-behavior" };

  if (
    /^no other (?:character|game) visuals or mechanics (?:change|are changed)$/.test(
      text,
    )
  )
    return { kind: "courier-only" };

  const color = /\b(cyan|hot pink|pink)\b/.exec(text)?.[1];
  if (color !== "cyan" && color !== "pink" && color !== "hot pink") return null;

  const marker =
    /^(?:the )?(courier|parcels?|drop-off)(?: sprite(?:\/appearance)?| appearance| marker)? (?:is displayed in|are displayed in|is|are|appears?) (?:cyan|pink|hot pink)(?:(?: in| during) gameplay)?$/.exec(
      text,
    )?.[1];
  switch (marker) {
    case "courier":
      return { kind: "gameplay", marker: "Courier", color };
    case "parcel":
    case "parcels":
      return { kind: "gameplay", marker: "Parcel", color };
    case "drop-off":
      return { kind: "gameplay", marker: "Drop-off", color };
  }
  if (
    /^any (?:relevant ui or sprite references for the courier also use (?:cyan|pink|hot pink)|courier references shown in ui match the new (?:cyan|pink|hot pink) color)$/.test(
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
