import { existsSync, unlinkSync } from "node:fs";

const STATE_FILES = [
  "data/outreach-partial.csv",
  "data/candidates-partial.json",
  "data/.mine-progress.json",
  "data/failures.json",
];

function main() {
  const removed: string[] = [];

  for (const file of STATE_FILES) {
    if (existsSync(file)) {
      unlinkSync(file);
      removed.push(file);
      console.log(`  Removed ${file}`);
    }
  }

  if (removed.length === 0) {
    console.log("Nothing to clean.");
  } else {
    console.log(`\nCleaned ${removed.length} state file(s).`);
  }
}

main();
