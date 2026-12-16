// Claude calls on the owner's Claude plan (Claude Code, headless) instead of the API key, for the calls
// whose answers never reach the funds' or the picks' prompts: the reading guide and your reading (ai.js
// readCalls), Ask the data (ai.js askSpec) and the AI strategist's own answer (ai.js analyze). The funds'
// decisions, the picks, the news digest, the weekly reviews and the article look-ups stay on the API
// (the funds are paused since 16 Dec 2026: README → The AI funds are paused). The Research tab (research.mjs)
// runs here too, with web search (claudeArgs `web`).
//
// On when the CLAUDE_CODE_OAUTH_TOKEN secret is set (made with `claude setup-token` by the plan's owner).
// subscriptionClient wraps the API client with the same `beta.messages.stream(request).finalMessage()`
// shape ai.js askClaude uses, so askClaude and its callers don't change. A request that searches the web
// goes to the API as before (its sources come from the API's search results). Any other request runs
// `claude -p` in an empty folder with only its own system prompt, no tools, no settings, no MCP servers,
// and the tool's schema as the answer's schema; the answer is checked against that schema here. It costs
// the API nothing, so its usage is zero and the spend ledger adds nothing. If Claude Code fails (the
// plan's limits, a token that's wrong or expired, an answer that doesn't fit), the call fails with that
// error: it never falls back to the API key (the owner's choice, 7 Dec 2026). Nothing from the prompt or
// the answer is printed: an error says only what went wrong.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schemaErrors, AIError } from '../ai.js';

export const CLAUDE_CODE_PKG = '@anthropic-ai/claude-code@2.1.337';
const TIMEOUT_MS = 10 * 60 * 1000;

const textOf = (content) => (typeof content === 'string' ? content
  : (content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n\n'));

export const usesSubscription = (env = process.env) => Boolean(env.CLAUDE_CODE_OAUTH_TOKEN);

// The `claude -p` arguments for one answer (exported for the tests). With `web` (the Research tab,
// research.mjs), Claude Code's own WebSearch and WebFetch are its only tools, on the plan like the rest:
// WebFetch only for the sites listed (`web.sites`), and any other tool or site is refused without asking.
export function claudeArgs({ model, system, schema, web = null }) {
  const tools = web
    ? ['--tools', 'WebSearch,WebFetch', '--permission-mode', 'dontAsk',
      // a domain rule matches that host only, so each site is allowed with and without www.
      '--allowedTools', 'WebSearch', ...(web.sites ?? []).flatMap((d) => (d.startsWith('www.') ? [d] : [d, `www.${d}`]).map((h) => `WebFetch(domain:${h})`))]
    : ['--tools', ''];
  return [
    '-p', '--output-format', 'json', '--model', model,
    '--system-prompt', textOf(system), ...tools, '--json-schema', JSON.stringify(schema),
    '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
    '--max-turns', String(web ? web.maxTurns ?? 40 : 4),
  ];
}

// The answer from `claude -p --output-format json`'s output: the structured output, checked against the
// schema. Throws an AIError that names only what went wrong.
export function answerFrom(stdout, schema) {
  let out;
  try { out = JSON.parse(stdout); } catch { throw new AIError('Claude Code gave no readable result'); }
  if (out?.is_error) throw new AIError(`Claude Code failed: ${String(out.result ?? out.subtype ?? 'error').slice(0, 160)}`);
  let input = out?.structured_output;
  if (input === undefined) {
    try { input = JSON.parse(String(out?.result ?? '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new AIError('Claude Code\'s answer wasn\'t JSON'); }
  }
  const errs = schemaErrors(schema, input);
  if (errs.length) throw new AIError(`Claude Code's answer didn't fit the schema (${errs.length} problem${errs.length === 1 ? '' : 's'}, first: ${errs[0]})`);
  return input;
}

// Runs one answer through `claude -p` on the plan's token. The API key is kept from it, so it can't bill
// the API.
export async function runClaude({ model, system, prompt, schema, web = null, env = process.env, spawnImpl = spawn, timeoutMs = TIMEOUT_MS }) {
  const cwd = await mkdtemp(join(tmpdir(), 'claude-code-'));
  const childEnv = { ...env };
  delete childEnv.ANTHROPIC_API_KEY;
  try {
    const stdout = await new Promise((resolve, reject) => {
      const child = spawnImpl('npx', ['--yes', CLAUDE_CODE_PKG, ...claudeArgs({ model, system, schema, web })], { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new AIError('Claude Code took too long')); }, timeoutMs);
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', () => {});
      child.on('error', (err) => { clearTimeout(timer); reject(new AIError(`Claude Code couldn't start (${err.code ?? err.name})`)); });
      child.on('close', () => { clearTimeout(timer); resolve(out); });
      child.stdin.end(prompt);
    });
    return answerFrom(stdout, schema);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// The API client, or with the plan's token set, one that answers through Claude Code (see the top).
export function subscriptionClient({ api, env = process.env, run = runClaude, log = console }) {
  if (!usesSubscription(env)) return api;
  const finalMessage = async (request) => {
    const tools = request.tools ?? [];
    const tool = tools.find((t) => t.name !== 'web_search' && t.input_schema);
    if (tools.some((t) => t.name === 'web_search') || !tool || request.messages?.length !== 1) return api.beta.messages.stream(request).finalMessage();
    let input;
    try {
      input = await run({ model: request.model, system: request.system, prompt: textOf(request.messages[0].content), schema: tool.input_schema, env });
    } catch (err) {
      const why = err instanceof AIError ? err.message : `Claude Code failed (${err?.name ?? 'error'})`;
      log.warn(`! ${why}; the API key wasn't used.`);
      throw new AIError(why);
    }
    log.log(`Claude Code (the Claude plan, no API cost): ${tool.name} on ${request.model}.`);
    return {
      model: request.model,
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'claude-code', name: tool.name, input }],
      usage: { input_tokens: 0, output_tokens: 0 },
    };
  };
  return { beta: { messages: { stream: (request) => ({ finalMessage: () => finalMessage(request) }) } }, subscription: true };
}
