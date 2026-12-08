export const deliveryActors = {
  visitor: { label: "User", icon: "user" },
  analyst: { label: "Intake bot", icon: "robot" },
  engineer: { label: "Engineer", icon: "user" },
  maintainer: { label: "Maintainer", icon: "user" },
  developer: { label: "Developer bot", icon: "robot" },
  reviewer: { label: "Code review bot", icon: "robot" },
  tester: { label: "QA bot", icon: "robot" },
  automation: { label: "GitHub bot", icon: "robot" },
  system: { label: "System", icon: "console" },
} as const;

export type DeliveryActor = keyof typeof deliveryActors;
