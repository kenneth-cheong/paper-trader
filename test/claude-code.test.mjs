import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { askSpec, analyze, ASK_TOOL, STRATEGIES_TOOL, AIError } from '../ai.js';
import { subscriptionClient, runClaude, answerFrom, claudeArgs, usesSubscription, CLAUDE_CODE_PKG } from '../scripts/claude-code.mjs';

const query = { answerable: true, reason: '', population: 'ex_dividend', market: 'SGX', symbols: ['D05.SI'], direction: 'any', size: 'any', volume: 'any', vix: 'any', index_trend: 'any', results: 'any', horizon: '1_month', expect: 'up' };
const symbols = [{ symbol: 'D05.SI', name: 'DBS Group', market: 'SGX' }];
const token = { CLAUDE_CODE_OAUTH_TOKEN: 'plan-token', ANTHROPIC_API_KEY: 'api-key' };
const quiet = { log() {}, warn() {} };

// An API client that answers with the given tool input and records each request.
const apiClient = (name, input) => {
  const calls = [];
  return {
    calls,
    beta: { messages: { stream: (req) => ({ finalMessage: async () => { calls.push(req); return { model: req.model, stop_reason: 'tool_use', content: [{ type: 'tool_use', name, input }], usage: { input_tokens: 2000, output_tokens: 150 } }; } }) } },
  };
};

test('without the plan token, the API client is used as it is', () => {
  const api = apiClient(ASK_TOOL.name, query);
  assert.equal(subscriptionClient({ api, env: { ANTHROPIC_API_KEY: 'k' } }), api);
  assert.equal(usesSubscription({}), false);
  assert.equal(usesSubscription(token), true);
});

test('with the plan token, a call with no web search runs on Claude Code and costs the API nothing', async () => {
  const api = apiClient(ASK_TOOL.name, query);
  const runs = [];
  const run = async (a) => { runs.push(a); return query; };
  const res = await askSpec({ client: subscriptionClient({ api, env: token, run, log: quiet }), question: 'Does DBS recover after going ex-dividend?', symbols });
  assert.deepEqual(res.input, query);
  assert.equal(res.usage.costUsd, 0);
  assert.equal(api.calls.length, 0);
  assert.equal(runs[0].model, 'claude-haiku-4-5');
  assert.deepEqual(runs[0].schema, ASK_TOOL.input_schema);
  assert.match(runs[0].system, /never answer the question yourself/);
  assert.match(runs[0].prompt, /The owner's question:\nDoes DBS recover/);
});

test('a call that searches the web goes to the API; the strategist\'s own answer runs on Claude Code', async () => {
  const strategies = { summary: 's', observations: [], caveats: '', strategies: [] };
  const api = apiClient('submit_news', { summary: 'quiet', items: [] });
  const runs = [];
  const run = async (a) => { runs.push(a); return strategies; };
  const context = { stocks: [{ symbol: 'D05.SI' }], now: '2026-12-07T00:00:00Z' };
  const res = await analyze({ client: subscriptionClient({ api, env: token, run, log: quiet }), context, quotes: { 'D05.SI': { name: 'DBS Group', market: 'SGX', price: 40 } } });
  assert.equal(api.calls.length, 1); // the news digest, with web search
  assert.ok(api.calls[0].tools.some((t) => t.name === 'web_search'));
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].schema, STRATEGIES_TOOL.input_schema);
  assert.equal(res.strategies.length, 0);
});

test('if Claude Code fails the call fails: it never falls back to the API key', async () => {
  const run = async () => { throw new AIError('Claude Code failed: Failed to authenticate. API Error: 401 OAuth access token is invalid.'); };
  const warned = [];
  const api = apiClient(ASK_TOOL.name, query);
  await assert.rejects(askSpec({ client: subscriptionClient({ api, env: token, run, log: { log() {}, warn: (m) => warned.push(m) } }), question: 'q', symbols }), /OAuth access token is invalid/);
  assert.equal(api.calls.length, 0);
  assert.match(warned[0], /the API key wasn't used/);
  const odd = apiClient(ASK_TOOL.name, query);
  await assert.rejects(askSpec({ client: subscriptionClient({ api: odd, env: token, run: async () => { throw new TypeError('boom'); }, log: quiet }), question: 'q', symbols }), /Claude Code failed \(TypeError\)/);
  assert.equal(odd.calls.length, 0);
});

test('answerFrom: the structured output, checked against the schema; errors never carry the answer', () => {
  assert.deepEqual(answerFrom(JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: query }), ASK_TOOL.input_schema), query);
  assert.deepEqual(answerFrom(JSON.stringify({ is_error: false, result: '```json\n' + JSON.stringify(query) + '\n```' }), ASK_TOOL.input_schema), query);
  assert.throws(() => answerFrom(JSON.stringify({ is_error: true, result: 'Failed to authenticate' }), ASK_TOOL.input_schema), /Claude Code failed: Failed to authenticate/);
  assert.throws(() => answerFrom(JSON.stringify({ is_error: false, structured_output: { ...query, horizon: 'secret words' } }), ASK_TOOL.input_schema), (err) => /didn't fit the schema/.test(err.message) && !/secret words/.test(err.message));
  assert.throws(() => answerFrom('not json', ASK_TOOL.input_schema), /no readable result/);
});

test('runClaude: claude -p with its own system prompt and no tools, the prompt on stdin, and no API key', async () => {
  let seen;
  const spawnImpl = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    child.stdin = { end: (input) => {
      seen = { cmd, args, opts, input };
      setImmediate(() => { child.stdout.emit('data', JSON.stringify({ is_error: false, structured_output: query })); child.emit('close', 0); });
    } };
    return child;
  };
  const out = await runClaude({ model: 'claude-haiku-4-5', system: 'sys', prompt: 'the question', schema: ASK_TOOL.input_schema, env: token, spawnImpl });
  assert.deepEqual(out, query);
  assert.equal(seen.cmd, 'npx');
  assert.deepEqual(seen.args.slice(0, 2), ['--yes', CLAUDE_CODE_PKG]);
  assert.deepEqual(seen.args.slice(2), claudeArgs({ model: 'claude-haiku-4-5', system: 'sys', schema: ASK_TOOL.input_schema }));
  assert.equal(seen.args[seen.args.indexOf('--tools') + 1], '');
  assert.equal(seen.args[seen.args.indexOf('--system-prompt') + 1], 'sys');
  assert.equal(seen.input, 'the question');
  assert.equal(seen.opts.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(seen.opts.env.CLAUDE_CODE_OAUTH_TOKEN, 'plan-token');
});
