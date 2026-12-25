import { allFeatures } from './features/index.mjs';
import { buildInputs } from './features/table.mjs';

const WAIT_MS = 10 * 60_000;

export const GIT_WAIT_MS = WAIT_MS;
export const FILE_WAIT_MS = WAIT_MS;
export const NEW_PROJECT_WAIT_MS = WAIT_MS;

// виды, объявленные фичами: срок по умолчанию общий, секретность объявляется явно
const declared = Object.fromEntries(
  Object.entries(buildInputs(allFeatures({}))).map(([kind, { ttl = WAIT_MS, secret = false, group }]) => [kind, { ttl, secret, ...(group ? { group } : {}) }]),
);

export const PENDING_INPUTS = Object.freeze(declared);

export const PENDING_INPUT_KINDS = Object.freeze(Object.keys(PENDING_INPUTS));

export const pendingKindsOf = (group) => PENDING_INPUT_KINDS.filter((kind) => PENDING_INPUTS[kind].group === group);

export const isPendingKind = (kind) => typeof kind === 'string' && Object.hasOwn(PENDING_INPUTS, kind);

export const isSecretPendingInput = (wait) => isPendingKind(wait?.kind) && PENDING_INPUTS[wait.kind].secret;

export const setPendingInput = (st, kind, fields = {}, now = Date.now()) => {
  // незарегистрированный вид получил бы срок по умолчанию и не считался бы секретом — это ошибка в коде
  if (!isPendingKind(kind)) throw new Error(`неизвестный вид ожидаемого ввода: ${kind}`);
  return (st.pendingInput = { kind, ...fields, at: now });
};

export const clearPendingInput = (st) => {
  st.pendingInput = null;
};

export const renewPendingInput = (st, wait, now = Date.now()) => setPendingInput(st, wait.kind, wait, now);

export const pendingKindMatches = (wait, kinds) => (Array.isArray(kinds) ? kinds : [kinds]).includes(wait?.kind);

export const isPendingExpired = (wait, now = Date.now()) => {
  if (!wait || !Number.isFinite(wait.at)) return true;
  const ttl = isPendingKind(wait.kind) ? PENDING_INPUTS[wait.kind].ttl : WAIT_MS;
  return now - wait.at > ttl;
};
