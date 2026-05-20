import { Command } from "commander";
import { readFileSync } from "node:fs";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { writeFileSync } from "node:fs";
import Table from "cli-table3";
import chalk from "chalk";
import { getDb } from "./lib/db.js";
import { getEnv } from "./lib/env.js";

const VALID_STATUSES = [
  "queued",
  "connection_sent",
  "connected",
  "dm_sent",
  "replied",
  "booked",
  "dp",
  "passed",
] as const;

type Status = (typeof VALID_STATUSES)[number];

const STATUS_COLORS: Record<Status, (s: string) => string> = {
  queued: chalk.gray,
  connection_sent: chalk.blue,
  connected: chalk.cyan,
  dm_sent: chalk.blue,
  replied: chalk.yellow,
  booked: chalk.green,
  dp: chalk.bgGreen.white,
  passed: chalk.red,
};

function colorStatus(status: string): string {
  const colorFn = STATUS_COLORS[status as Status];
  return colorFn ? colorFn(status) : status;
}

function parseId(input: string): number {
  const id = parseInt(input, 10);
  if (Number.isNaN(id) || id <= 0) {
    console.error(chalk.red(`Invalid ID: "${input}" — must be a positive integer`));
    process.exit(1);
  }
  return id;
}

const program = new Command();
program.name("tracker").description("TinyOps outreach tracker CLI").version("0.1.0");

program
  .command("import <csv_path>")
  .description("Bulk import candidates from outreach.csv")
  .action((csvPath: string) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const content = readFileSync(csvPath, "utf-8");
    const records = parse(content, { columns: true, skip_empty_lines: true }) as Record<string, string>[];

    const insert = db.prepare(`
      INSERT OR IGNORE INTO candidates (login, name, company, github_url, linkedin_url, twitter_url, score, top_signal, connection_request, github_message, followup_dm)
      VALUES (@login, @name, @company, @github_url, @linkedin_url, @twitter_url, @score, @top_signal, @connection_request, @github_message, @followup_dm)
    `);

    let imported = 0;
    let skipped = 0;

    const tx = db.transaction(() => {
      for (const row of records) {
        const result = insert.run({
          login: row.login,
          name: row.name || null,
          company: row.company || null,
          github_url: row.github_url,
          linkedin_url: row.linkedin_url || null,
          twitter_url: row.twitter_url || null,
          score: parseInt(row.score) || 0,
          top_signal: row.top_signal || null,
          connection_request: row.connection_request || null,
          github_message: row.github_message || null,
          followup_dm: row.followup_dm || null,
        });
        if (result.changes > 0) imported++;
        else skipped++;
      }
    });

    tx();
    console.log(`Imported ${imported} new candidates, skipped ${skipped} duplicates`);
  });

program
  .command("queue")
  .description("Show next candidates to outreach")
  .option("--limit <n>", "Number of candidates to show", "20")
  .action((opts: { limit: string }) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const limit = parseInt(opts.limit);
    const rows = db
      .prepare(
        `SELECT id, name, company, score, top_signal, linkedin_url FROM candidates WHERE status = 'queued' ORDER BY score DESC LIMIT ?`
      )
      .all(limit) as { id: number; name: string; company: string; score: number; top_signal: string; linkedin_url: string }[];

    if (rows.length === 0) {
      console.log(chalk.yellow("No candidates in queue."));
      return;
    }

    const table = new Table({
      head: ["ID", "Name", "Company", "Score", "Top Signal", "LinkedIn"],
      style: { head: ["cyan"] },
    });

    for (const row of rows) {
      table.push([
        row.id,
        row.name || "—",
        row.company || "—",
        row.score,
        row.top_signal || "—",
        row.linkedin_url || "—",
      ]);
    }

    console.log(table.toString());
  });

program
  .command("show <id>")
  .description("Show full candidate detail")
  .action((id: string) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const candidate = db.prepare("SELECT * FROM candidates WHERE id = ?").get(parseId(id)) as Record<string, unknown> | undefined;

    if (!candidate) {
      console.error(chalk.red(`Candidate #${id} not found`));
      process.exit(1);
    }

    console.log(chalk.bold(`\n${candidate.name || candidate.login}`));
    console.log(`  Status: ${colorStatus(candidate.status as string)}`);
    console.log(`  Company: ${candidate.company || "—"}`);
    console.log(`  Score: ${candidate.score}`);
    console.log(`  Signal: ${candidate.top_signal || "—"}`);
    console.log(`  GitHub: ${candidate.github_url}`);
    console.log(`  LinkedIn: ${candidate.linkedin_url || "—"}`);
    console.log(`  Twitter: ${candidate.twitter_url || "—"}`);
    if (candidate.notes) console.log(`  Notes: ${candidate.notes}`);
    console.log(`  Imported: ${candidate.imported_at}`);
    console.log(`  Updated: ${candidate.updated_at}`);

    if (candidate.connection_request) {
      console.log(chalk.bold("\n  Connection Request:"));
      console.log(`  ${candidate.connection_request}`);
    }
    if (candidate.github_message) {
      console.log(chalk.bold("\n  GitHub Message:"));
      console.log(`  ${candidate.github_message}`);
    }
    if (candidate.followup_dm) {
      console.log(chalk.bold("\n  Follow-up DM:"));
      console.log(`  ${candidate.followup_dm}`);
    }

    const touchpoints = db
      .prepare("SELECT * FROM touchpoints WHERE candidate_id = ? ORDER BY occurred_at DESC")
      .all(parseId(id)) as { channel: string; action: string; note: string; occurred_at: string }[];

    if (touchpoints.length > 0) {
      console.log(chalk.bold("\n  Touchpoints:"));
      for (const tp of touchpoints) {
        console.log(`    ${tp.occurred_at} | ${tp.channel} | ${tp.action}${tp.note ? ` | ${tp.note}` : ""}`);
      }
    }
    console.log();
  });

program
  .command("mark <id> <status>")
  .description("Update candidate status")
  .option("--note <note>", "Optional note")
  .action((id: string, status: string, opts: { note?: string }) => {
    if (!VALID_STATUSES.includes(status as Status)) {
      console.error(chalk.red(`Invalid status: ${status}`));
      console.error(`Valid: ${VALID_STATUSES.join(", ")}`);
      process.exit(1);
    }

    const db = getDb(getEnv().TRACKER_DB_PATH);
    const candidate = db.prepare("SELECT id, login, status FROM candidates WHERE id = ?").get(parseId(id)) as { id: number; login: string; status: string } | undefined;

    if (!candidate) {
      console.error(chalk.red(`Candidate #${id} not found`));
      process.exit(1);
    }

    const oldStatus = candidate.status;

    db.prepare(
      "UPDATE candidates SET status = ?, last_touch_at = datetime('now'), updated_at = datetime('now'), notes = COALESCE(?, notes) WHERE id = ?"
    ).run(status, opts.note || null, parseId(id));

    const channelMap: Record<string, string> = {
      connection_sent: "linkedin_connection",
      connected: "linkedin_connection",
      dm_sent: "linkedin_dm",
      replied: "linkedin_dm",
      booked: "linkedin_dm",
      dp: "linkedin_dm",
      passed: "linkedin_dm",
    };

    const actionMap: Record<string, string> = {
      connection_sent: "sent",
      connected: "accepted",
      dm_sent: "sent",
      replied: "replied",
      booked: "booked",
      dp: "booked",
      passed: "passed",
    };

    db.prepare(
      "INSERT INTO touchpoints (candidate_id, channel, action, note) VALUES (?, ?, ?, ?)"
    ).run(parseId(id), channelMap[status] || "other", actionMap[status] || status, opts.note || null);

    console.log(`Marked ${candidate.login} as ${colorStatus(status)} (was: ${colorStatus(oldStatus)})`);
  });

program
  .command("touch <id> <channel> <action>")
  .description("Add a touchpoint without changing status")
  .option("--note <note>", "Optional note")
  .action((id: string, channel: string, action: string, opts: { note?: string }) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const candidate = db.prepare("SELECT id, login FROM candidates WHERE id = ?").get(parseId(id)) as { id: number; login: string } | undefined;

    if (!candidate) {
      console.error(chalk.red(`Candidate #${id} not found`));
      process.exit(1);
    }

    db.prepare(
      "INSERT INTO touchpoints (candidate_id, channel, action, note) VALUES (?, ?, ?, ?)"
    ).run(parseId(id), channel, action, opts.note || null);

    db.prepare("UPDATE candidates SET last_touch_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(
      parseId(id)
    );

    console.log(`Added touchpoint for ${candidate.login}: ${channel} / ${action}`);
  });

program
  .command("followup")
  .description("Show candidates needing follow-up")
  .option("--days <n>", "Days since last touch", "3")
  .action((opts: { days: string }) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const days = parseInt(opts.days);
    const rows = db
      .prepare(
        `SELECT id, name, login, last_touch_at, github_url, followup_dm
         FROM candidates
         WHERE status = 'connected'
           AND (last_touch_at IS NULL OR julianday('now') - julianday(last_touch_at) > ?)
         ORDER BY score DESC`
      )
      .all(days) as { id: number; name: string; login: string; last_touch_at: string; github_url: string; followup_dm: string }[];

    if (rows.length === 0) {
      console.log(chalk.green("No follow-ups needed."));
      return;
    }

    const table = new Table({
      head: ["ID", "Name", "Days Since Touch", "GitHub", "Follow-up DM"],
      style: { head: ["cyan"] },
      colWidths: [6, 20, 8, 30, 50],
      wordWrap: true,
    });

    for (const row of rows) {
      const daysSince = row.last_touch_at
        ? Math.floor((Date.now() - new Date(row.last_touch_at + "Z").getTime()) / (1000 * 60 * 60 * 24))
        : "—";
      table.push([
        row.id,
        row.name || row.login,
        daysSince,
        row.github_url,
        (row.followup_dm || "").slice(0, 100) + (row.followup_dm && row.followup_dm.length > 100 ? "..." : ""),
      ]);
    }

    console.log(table.toString());
  });

program
  .command("stats")
  .description("Show outreach funnel metrics")
  .action(() => {
    const db = getDb(getEnv().TRACKER_DB_PATH);

    const counts = db
      .prepare("SELECT status, COUNT(*) as count FROM candidates GROUP BY status")
      .all() as { status: string; count: number }[];

    const countMap: Record<string, number> = {};
    let total = 0;
    for (const row of counts) {
      countMap[row.status] = row.count;
      total += row.count;
    }

    const queued = countMap["queued"] || 0;
    const connSent = countMap["connection_sent"] || 0;
    const connected = countMap["connected"] || 0;
    const dmSent = countMap["dm_sent"] || 0;
    const replied = countMap["replied"] || 0;
    const booked = countMap["booked"] || 0;
    const dp = countMap["dp"] || 0;
    const passed = countMap["passed"] || 0;

    const pct = (n: number, base: number) => (base > 0 ? `(${((n / base) * 100).toFixed(0)}%)` : "");

    console.log(chalk.bold("\nOutreach Funnel\n"));
    console.log(`  ${colorStatus("queued")}            ${queued}`);
    console.log(`  ${colorStatus("connection_sent")}   ${connSent}  ${pct(connSent, queued + connSent + connected + dmSent + replied + booked + dp + passed)}`);
    console.log(`  ${colorStatus("connected")}         ${connected}  ${pct(connected, connSent)} acceptance rate`);
    console.log(`  ${colorStatus("dm_sent")}           ${dmSent}`);
    console.log(`  ${colorStatus("replied")}           ${replied}  ${pct(replied, dmSent)} reply rate`);
    console.log(`  ${colorStatus("booked")}            ${booked}  ${pct(booked, replied)}`);
    console.log(`  ${colorStatus("dp")}                ${dp}  ${pct(dp, booked)} conversion`);
    console.log(`  ${colorStatus("passed")}            ${passed}`);
    console.log(`\n  Total: ${total}`);

    // Avg time-to-DP
    const dpCandidates = db
      .prepare(
        `SELECT c.imported_at, MAX(t.occurred_at) as dp_at
         FROM candidates c
         JOIN touchpoints t ON t.candidate_id = c.id
         WHERE c.status = 'dp'
         GROUP BY c.id`
      )
      .all() as { imported_at: string; dp_at: string }[];

    if (dpCandidates.length > 0) {
      const totalDays = dpCandidates.reduce((sum, row) => {
        const days = (new Date(row.dp_at).getTime() - new Date(row.imported_at).getTime()) / (1000 * 60 * 60 * 24);
        return sum + days;
      }, 0);
      console.log(`\n  Avg time-to-DP: ${(totalDays / dpCandidates.length).toFixed(1)} days`);
    }
    console.log();
  });

program
  .command("search <query>")
  .description("Search candidates by name, company, or login")
  .action((query: string) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const rows = db
      .prepare(
        `SELECT id, login, name, company, status, score, github_url
         FROM candidates
         WHERE name LIKE ? OR company LIKE ? OR login LIKE ? OR github_url LIKE ?
         ORDER BY score DESC
         LIMIT 20`
      )
      .all(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`) as { id: number; login: string; name: string; company: string; status: string; score: number; github_url: string }[];

    if (rows.length === 0) {
      console.log(chalk.yellow(`No results for "${query}"`));
      return;
    }

    const table = new Table({
      head: ["ID", "Login", "Name", "Company", "Status", "Score"],
      style: { head: ["cyan"] },
    });

    for (const row of rows) {
      table.push([row.id, row.login, row.name || "—", row.company || "—", colorStatus(row.status), row.score]);
    }

    console.log(table.toString());
  });

program
  .command("export <out_path>")
  .description("Export full database to CSV")
  .action((outPath: string) => {
    const db = getDb(getEnv().TRACKER_DB_PATH);
    const rows = db.prepare("SELECT * FROM candidates ORDER BY score DESC").all();
    const csv = stringify(rows as Record<string, unknown>[], { header: true });
    writeFileSync(outPath, csv);
    console.log(`Exported ${(rows as unknown[]).length} candidates to ${outPath}`);
  });

program.parse();
