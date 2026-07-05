export interface DemoDefinition {
  id: string;
  title: string;
  description: string;
  defaultRequest: string;
}

export const demos: DemoDefinition[] = [
  {
    id: "sneaker-shopping",
    title: "Sneaker Shopping Agent",
    description:
      "Finds sneaker listings, compares landed cost, checks seller quality, and explains the best options.",
    defaultRequest: "Find me Salomon sneakers under $80 shipped to France.",
  },
];

export function getDemo(id: string) {
  return demos.find((demo) => demo.id === id);
}

export function formatDemoList() {
  return demos
    .map((demo) => `- ${demo.id}: ${demo.title}\n  ${demo.description}`)
    .join("\n");
}

