import { execFile as nodeExecFile } from "node:child_process";

const BLOCKED = "GENERATION_COMMAND_BLOCKED";
const FAILED = "LIBTV_COMMAND_FAILED";
const SECRET_FIELD = /((?:["']?(?:authorization|api[-_ ]?key|token|cookie)["']?)\s*[:=]\s*)(?:.*)$/i;
const PROJECT_LIST_FLAGS = new Set(["-p", "--page", "-s", "--page-size", "-o", "--order-by", "--name", "-t", "--team-id", "-w", "--workspace"]);
const PROJECT_SCOPE_FLAGS = new Set(["-p", "--project"]);
const GROUP_CREATE_FLAGS = new Set(["-p", "--project", "-g", "--group", "--node"]);
const NODE_SCOPE_FLAGS = new Set(["-p", "--project", "-g", "--group"]);
const NODE_DATA_FLAGS = new Set(["--prompt", "-s", "--set", "-u", "--update", "--left", "--right", "--left-add", "--left-rm", "--right-add", "--right-rm"]);
const NODE_KEY_FLAGS = new Set(["--name", ...NODE_SCOPE_FLAGS, ...NODE_DATA_FLAGS]);
const MODEL_SEARCH_FLAGS = new Set(["-t", "--type"]);

function blocked() {
  throw new Error(BLOCKED);
}

function blockedSwitch(value) {
  const lowered = String(value).toLowerCase();
  return lowered === "--" || lowered === "--run" || lowered === "-r" || lowered.startsWith("--run=") || lowered.startsWith("-r=");
}

function validateArgs(args) {
  if (!Array.isArray(args) || args.length === 0) blocked();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (typeof arg !== "string" || arg.includes("\u0000")) blocked();
    if (blockedSwitch(arg)) blocked();
  }
}

function uuid(value) {
  return /^[a-f0-9]{32}$/i.test(value) || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
}

function parseFlags(tokens, allowed) {
  const seen = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const flag = tokens[index];
    if (!allowed.has(flag) || blockedSwitch(flag)) blocked();
    const value = tokens[index + 1];
    if (value === undefined || value === "" || blockedSwitch(value)) blocked();
    seen.push(flag);
    index += 1;
  }
  return seen;
}

function nameAndFlags(args, flags, requireType = false, actionIndex = 1) {
  const name = args[actionIndex + 1];
  if (typeof name !== "string" || !name.trim() || name.startsWith("-")) blocked();
  const rest = args.slice(actionIndex + 2);
  const seen = parseFlags(rest, flags);
  if (requireType && !seen.some((value) => value === "-t" || value === "--type")) blocked();
}

function nodeAction(args) {
  let index = 1;
  const seenCoordinates = new Set();
  while (args[index] === "--x" || args[index] === "--y") {
    const flag = args[index];
    if (seenCoordinates.has(flag)) blocked();
    const value = args[index + 1];
    if (value === undefined || value === "" || blockedSwitch(value) || !Number.isFinite(Number(value))) blocked();
    seenCoordinates.add(flag);
    index += 2;
  }
  const action = args[index];
  if (seenCoordinates.size && action !== "create") blocked();
  return { action, index };
}

function listFlags(args, flags) {
  parseFlags(args.slice(2), flags);
}

export function assertNonGeneratingArgs(args) {
  validateArgs(args);
  const [root, action] = args;
  if (root === "account") {
    if (action !== "info" || args.length !== 2) blocked();
    return;
  }
  if (root === "project") {
    if (args.length === 1 || (action && uuid(action) && args.length === 2)) return;
    if (action === "list") listFlags(args, PROJECT_LIST_FLAGS);
    else blocked();
    return;
  }
  if (root === "group") {
    if (action === "list") listFlags(args, PROJECT_SCOPE_FLAGS);
    else if (action === "create") { nameAndFlags(args, GROUP_CREATE_FLAGS); }
    else blocked();
    return;
  }
  if (root === "node") {
    const node = nodeAction(args);
    if (node.action === "list") {
      if (node.index !== 1) blocked();
      listFlags(args, NODE_SCOPE_FLAGS);
    } else if (node.action === "create") nameAndFlags(args, new Set([...NODE_SCOPE_FLAGS, ...NODE_DATA_FLAGS, "-t", "--type"]), true, node.index);
    else if (node.action && node.action.trim() && node.action !== "delete" && !node.action.startsWith("-")) {
      if (node.index !== 1) blocked();
      listFlags(args, NODE_KEY_FLAGS);
    }
    else blocked();
    return;
  }
  if (root === "model") {
    if (action === "search") {
      const rest = args.slice(2);
      let keyword = false;
      const seen = [];
      for (let index = 0; index < rest.length; index += 1) {
        if (MODEL_SEARCH_FLAGS.has(rest[index])) {
          const value = rest[index + 1];
          if (value === undefined || value === "" || blockedSwitch(value)) blocked();
          seen.push(rest[index]);
          index += 1;
        } else if (rest[index].startsWith("-")) blocked();
        else if (rest[index].trim()) keyword = true;
      }
      if (!keyword && !seen.length) blocked();
    } else if (!action || !action.trim() || action.startsWith("-") || args.length !== 2) blocked();
    return;
  }
  blocked();
}

export function parseCliOutput(stdout) {
  const text = String(stdout || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const lines = text.split(/\r?\n/).filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return { text: line }; }
    });
    return lines.length === 1 ? lines[0] : lines;
  }
}

function redact(text) {
  return String(text || "").split(/\r?\n/).map((line) => line.replace(SECRET_FIELD, "$1[REDACTED_SECRET]")).join("\n").slice(0, 4000);
}

function exitCode(cause) {
  return cause && (cause.code ?? cause.status);
}

export function createLibTvRunner({ executable = process.env.LIBTV_BIN || "libtv", execFileImpl = nodeExecFile } = {}) {
  return async function run(args, { cwd } = {}) {
    assertNonGeneratingArgs(args);
    const safeArgs = args.slice();
    return await new Promise((resolve, reject) => {
      const fail = (cause, stderr = "") => {
        const error = new Error(FAILED);
        error.code = FAILED;
        error.exitCode = exitCode(cause);
        error.stderr = redact(stderr);
        reject(error);
      };
      try {
        const child = execFileImpl(executable, safeArgs, { cwd, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }, (cause, stdout, stderr) => {
          if (cause) fail(cause, stderr);
          else resolve({ stdout, stderr, json: parseCliOutput(stdout) });
        });
        child?.stdin?.end?.();
      } catch (cause) {
        fail(cause);
      }
    });
  };
}
