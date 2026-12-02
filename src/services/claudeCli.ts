/**
 * Runs Claude through the locally installed Claude Code CLI (`claude -p`), so calls use your
 * Claude Code login / subscription instead of a pay-per-use API key.
 */
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "../config.js";

export interface CliRequest<T> {
  prompt: string;
  system?: string;
  /** When set, Claude must answer with JSON matching this schema; the parsed object is returned. */
  schema?: z.ZodType<T>;
  /** Built-in Claude Code tools to allow, e.g. ["WebSearch"]. Default: none. */
  tools?: string[];
  effort?: "low" | "medium" | "high";
  /** JPEG images, written to a temp folder that Claude reads in order. */
  images?: Buffer[];
  timeoutMs?: number;
}

interface CliResult {
  is_error?: boolean;
  subtype?: string;
  stop_reason?: string | null;
  result?: string;
  structured_output?: unknown;
}

const WORK_ROOT = path.join(os.tmpdir(), "thumbnail-studio-claude");

export async function runClaudeCli<T = string>(req: CliRequest<T>): Promise<T> {
  // A fresh empty folder per call: no project files or CLAUDE.md leak in, and images live there.
  const cwd = path.join(WORK_ROOT, randomUUID());
  await fsp.mkdir(cwd, { recursive: true });
  try {
    const tools = [...(req.tools ?? [])];
    let prompt = req.prompt;
    if (req.images?.length) {
      const frames = req.images.map((img, i) => ({ img, name: `frame-${String(i + 1).padStart(2, "0")}.jpg` }));
      await Promise.all(frames.map((f) => fsp.writeFile(path.join(cwd, f.name), f.img)));
      const names = frames.map((f) => f.name);
      if (!tools.includes("Read")) tools.push("Read");
      prompt = `First use the Read tool to view these image files in this order: ${names.join(", ")}.\n\n${prompt}`;
    }

    const args = [
      "-p",
      "--output-format", "json",
      "--no-session-persistence",
      // Skip user-level settings (personal hooks, plugins) and MCP servers: this is a plain model call.
      "--setting-sources", "project",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--tools", tools.join(","),
      "--model", config.claudeModel,
    ];
    if (tools.length) args.push("--allowedTools", tools.join(","));
    if (req.effort) args.push("--effort", req.effort);
    if (req.system) args.push("--system-prompt", req.system);
    if (req.schema) {
      const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
      args.push("--json-schema", JSON.stringify(jsonSchema));
    }

    const stdout = await spawnClaude(args, prompt, cwd, req.timeoutMs ?? 5 * 60_000);

    let out: CliResult;
    try {
      out = JSON.parse(stdout);
    } catch {
      throw new Error(`Unexpected output from Claude Code CLI: ${stdout.slice(0, 300)}`);
    }
    if (out.is_error || out.subtype !== "success") {
      const msg = out.result || out.subtype || "unknown error";
      if (/log ?in|not logged|auth/i.test(msg)) {
        throw new Error(`Claude Code is not signed in. Run \`claude\` in a terminal and log in, then try again. (${msg})`);
      }
      throw new Error(`Claude Code CLI error: ${msg}`);
    }
    if (out.stop_reason === "refusal") throw new Error("Claude declined this request. Try rephrasing your notes.");

    if (req.schema) {
      const raw = out.structured_output ?? safeJson(out.result);
      const parsed = req.schema.safeParse(raw);
      if (!parsed.success) throw new Error("Claude's answer did not match the expected format. Please try again.");
      return parsed.data;
    }
    return (out.result ?? "").trim() as T;
  } finally {
    await fsp.rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

function safeJson(s?: string): unknown {
  try {
    return s ? JSON.parse(s) : undefined;
  } catch {
    return undefined;
  }
}

function spawnClaude(args: string[], stdin: string, cwd: string, timeoutMs: number): Promise<string> {
  // Never let the CLI pick up an API key: that would bill the API instead of the subscription.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;

  return new Promise((resolve, reject) => {
    const child = spawn(config.claudeCliPath, args, { cwd, env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Claude Code CLI timed out after ${Math.round(timeoutMs / 1000)} s.`));
    }, timeoutMs);

    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        e.code === "ENOENT"
          ? new Error(`Claude Code CLI not found at "${config.claudeCliPath}". Install it or set CLAUDE_CLI_PATH in .env.`)
          : e,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // The CLI prints a JSON result even on most errors; let the caller interpret it.
      if (stdout.trim()) return resolve(stdout);
      reject(new Error(`Claude Code CLI exited with code ${code}: ${stderr.trim().slice(0, 500) || "no output"}`));
    });
    child.stdin.end(stdin);
  });
}
