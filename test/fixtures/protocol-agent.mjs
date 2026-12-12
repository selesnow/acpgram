import { appendFileSync } from 'node:fs';
import readline from 'node:readline';

const scenario = process.env.FAKE_PROTOCOL ?? '';
const logPath = process.env.FAKE_LOG;
const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const commands = scenario === 'commands' ? { availableCommands: [{ name: '/compact' }, { name: 'Model' }] } : {};
// authMethods как у живых CLI: Grok 1.0.92, Gemini CLI 0.72.1, codex-acp 2.6.0
const AUTH_METHODS = {
  grok: [{ id: 'grok.com' }, { id: 'xai.api_key' }, { id: 'cached_token' }],
  gemini: [{ id: 'oauth-personal' }, { id: 'gemini-api-key' }, { id: 'vertex-ai' }, { id: 'gateway' }],
  codex: [{ id: 'api-key' }, { id: 'chat-gpt' }],
};
const authMethods = scenario.startsWith('auth_elicitation') ? [{ id: 'chat-gpt-device-code', name: 'ChatGPT (device code)' }]
  : scenario.includes('gemini') ? AUTH_METHODS.gemini
    : scenario.includes('codex') ? AUTH_METHODS.codex
      : scenario.startsWith('auth') ? AUTH_METHODS.grok : null;
const log = (msg) => {
  if (logPath) appendFileSync(logPath, `${JSON.stringify({ at: Date.now(), msg })}\n`);
};

let pendingPromptId = null;
let pendingAuthId = null;
let authenticated = false;

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  log(msg);

  if (msg.id !== undefined && !msg.method && pendingAuthId !== null) {
    const authId = pendingAuthId;
    pendingAuthId = null;
    if (msg.result?.action === 'accept') return send({ jsonrpc: '2.0', id: authId, result: {} });
    return send({ jsonrpc: '2.0', id: authId, error: { code: -32000, message: 'Authentication required' } });
  }

  if (msg.id !== undefined && !msg.method && pendingPromptId !== null && [9001, 9002, 9003, 9004, 9005].includes(msg.id)) {
    const promptId = pendingPromptId;
    pendingPromptId = null;
    return send({
      jsonrpc: '2.0',
      id: promptId,
      result: { stopReason: 'end_turn', ...(msg.result ?? {}), botError: msg.error ?? null },
    });
  }

  switch (msg.method) {
    case 'initialize':
      return send({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { promptCapabilities: { image: true } },
          ...(authMethods ? { authMethods } : {}),
        },
      });
    case 'authenticate':
      authenticated = true;
      if (scenario === 'auth_elicitation') {
        pendingAuthId = msg.id;
        return send({
          jsonrpc: '2.0',
          id: 9101,
          method: 'elicitation/create',
          params: { mode: 'url', elicitationId: 'e1', url: 'https://example.test/device', message: 'Sign in to ChatGPT and enter this code: ABCD-EFGH' },
        });
      }
      if (scenario === 'auth_error') return send({ jsonrpc: '2.0', id: msg.id, error: { code: -73, message: 'auth failed' } });
      if (scenario === 'auth_already') return send({ jsonrpc: '2.0', id: msg.id, error: { code: -73, message: 'Already authenticated' } });
      return send({ jsonrpc: '2.0', id: msg.id, result: {} });
    case 'session/new':
      if (scenario.startsWith('lazy') && !authenticated) return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Authentication required' } });
      return send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', modes: { currentModeId: 'default' }, ...commands } });
    case 'session/load': {
      if (scenario.startsWith('lazy') && !authenticated) return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Authentication required' } });
      if (scenario === 'load_fail') return send({ jsonrpc: '2.0', id: msg.id, error: { code: -73, message: 'session not found' } });
      const update = (text) => ({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
      });
      send(update('старая история'));
      send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId, modes: { currentModeId: 'default' }, ...commands } });
      setTimeout(() => send(update('конец истории')), 20);
      return;
    }
    case 'session/set_mode':
      return send({ jsonrpc: '2.0', id: msg.id, result: {} });
    case 'session/prompt':
      pendingPromptId = msg.id;
      if (scenario === 'permission') {
        return send({ jsonrpc: '2.0', id: 9001, method: 'session/request_permission', params: { title: 'Разрешить?', options: [{ optionId: 'allow', name: 'Allow' }] } });
      }
      if (scenario === 'unknown_method') {
        return send({ jsonrpc: '2.0', id: 9002, method: 'custom/ask', params: { question: '?' } });
      }
      if (scenario === 'proto_method') {
        return send({ jsonrpc: '2.0', id: 9005, method: 'toString', params: {} });
      }
      if (scenario === 'question') {
        return send({
          jsonrpc: '2.0',
          id: 9003,
          method: '_x.ai/ask_user_question',
          params: { sessionId: 's1', questions: [{ question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false }] },
        });
      }
      if (scenario === 'plan') {
        return send({ jsonrpc: '2.0', id: 9004, method: 'x.ai/exit_plan_mode', params: { sessionId: 's1', plan: 'Do the work' } });
      }
      if (scenario === 'prompt_error') {
        return send({ jsonrpc: '2.0', id: msg.id, error: { code: -42, message: 'boom' } });
      }
      if (scenario === 'update_throw') {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'событие' } } },
        });
      }
      return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    default:
      if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'nope' } });
  }
});
