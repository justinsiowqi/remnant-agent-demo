import { config } from "./config.js";
import { createOllamaClient } from "./llm/ollama.js";
import { createRemnantClient } from "./remnant-client.js";
import { runSneakerShoppingAgent } from "./agents/sneaker-shopping-agent.js";
import { demos, formatDemoList, getDemo } from "./demos/index.js";
import { formatQuoteLine, summarizeSimilar } from "./utils/format.js";

interface CliOptions {
  demoId: string;
  json: boolean;
  list: boolean;
  help: boolean;
  request: string;
}

function parseArgs(argv: string[]): CliOptions {
  const args = [...argv];
  const options: CliOptions = {
    demoId: "sneaker-shopping",
    json: false,
    list: false,
    help: false,
    request: "",
  };
  const requestParts: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--demo") {
      options.demoId = args[index + 1] ?? options.demoId;
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--list") {
      options.list = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      requestParts.push(arg);
    }
  }

  options.request = requestParts.join(" ").trim();
  return options;
}

function printHelp() {
  console.log(`
Remnant Agent Demo

Usage:
  npm run dev -- [buyer request]
  npm run dev -- --demo sneaker-shopping 'Find me Salomon sneakers under $80 shipped to France.'
  npm run dev -- --list

Options:
  --demo <id>  Demo to run. Defaults to sneaker-shopping.
  --json       Print the full structured run output as JSON.
  --list       List available demos.
  --help       Show this help.
`);
}

function formatDecision(entry: Awaited<ReturnType<typeof runSneakerShoppingAgent>>["decisionLog"][number]) {
  const status = entry.success ? "ok" : "failed";
  return `- ${entry.iteration}. ${entry.action} (${status}) - ${entry.rationale}\n  ${entry.observation}`;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));

  if (cli.help) {
    printHelp();
    return;
  }

  if (cli.list) {
    console.log(formatDemoList());
    return;
  }

  const demo = getDemo(cli.demoId);
  if (!demo) {
    throw new Error(`Unknown demo "${cli.demoId}". Available demos:\n${formatDemoList()}`);
  }

  const request = cli.request || demo.defaultRequest;
  const llm = createOllamaClient({
    baseUrl: config.ollamaBaseUrl,
    model: config.ollamaModel,
  });
  const remnant = createRemnantClient({
    baseUrl: config.remnantApiBaseUrl,
    token: config.remnantAgentToken,
  });

  console.log(`\n${demo.title}`);
  console.log(demo.description);
  console.log(`Request: ${request}`);
  console.log(`Remnant: ${config.remnantApiBaseUrl}`);
  console.log(`Model:   ${config.ollamaModel}\n`);

  const result = await runSneakerShoppingAgent({ request, llm, remnant });

  if (cli.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log("Intent");
  console.log(JSON.stringify(result.intent, null, 2));

  console.log("\nRecommendation");
  console.log(result.recommendation);

  console.log("\nTop Quotes");
  for (const quote of result.quotes.slice(0, 5)) {
    console.log(formatQuoteLine(config.remnantApiBaseUrl, quote));
  }

  console.log("\nSimilar Listings");
  console.log(summarizeSimilar(result.similar));

  console.log("\nAgent Decisions");
  console.log(result.decisionLog.map(formatDecision).join("\n"));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
