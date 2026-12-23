import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acpgram-git-advanced-exports-'));
process.env.ACPGRAM_HOME = home;
const ctx = await import('../src/ctx.mjs');
const advanced = await import('../src/gitAdvanced.mjs');
const advancedUi = await import('../src/gitAdvancedUi.mjs');

const ADVANCED_EXPORTS = [
  'abortHistory',
  'abortMerge',
  'addRemote',
  'addSubmodule',
  'amendCommit',
  'branchRemote',
  'checkBranch',
  'cherryPickCommit',
  'commitHistory',
  'commitSelection',
  'commitShow',
  'compareBranches',
  'compareDiff',
  'conflictFiles',
  'continueHistory',
  'continueMerge',
  'createLightweightTag',
  'createTag',
  'deleteBranch',
  'deleteRemoteBranch',
  'deleteRemoteTag',
  'deleteTag',
  'fetchRemote',
  'lfsInstall',
  'lfsPull',
  'lfsStatus',
  'lfsTrack',
  'listRemotes',
  'listTags',
  'markResolved',
  'mergeChanges',
  'protectedBranches',
  'pushAllTags',
  'pushBranch',
  'pushRemote',
  'pushTag',
  'removeRemote',
  'renameBranch',
  'renameRemote',
  'repoSecurityInfo',
  'revertCommit',
  'setRemotePushUrl',
  'setRemoteUrl',
  'setUpstream',
  'stashApply',
  'stashBranch',
  'stashDiff',
  'stashDrop',
  'stashList',
  'stashPop',
  'stashSave',
  'submoduleStatus',
  'submoduleUpdate',
  'syncSubmodules',
  'tagName',
  'undoCommit',
];

const ADVANCED_UI_EXPORTS = ['ADV_ACTIONS', 'ADV_INPUTS', 'onAdvancedCallback', 'onAdvancedInput'];

const ADV_ACTIONS = ['adv', 'advm', 'advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU', 'advs', 'advb', 'advt', 'advr', 'advx', 'advmr', 'advi'];

const ADV_INPUTS = [
  'gitBranchNew',
  'gitBranchRename',
  'gitCommitMessage',
  'gitStashMessage',
  'gitStashBranch',
  'gitTagName',
  'gitTagMessage',
  'gitRemoteName',
  'gitRemoteUrl',
  'gitSubmoduleUrl',
  'gitSubmodulePath',
  'gitLfsPattern',
  'gitIssueTitle',
  'gitIssueBody',
  'gitIssueComment',
];

after(() => {
  ctx.db.close();
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    assert.ok(true);
  }
});

test('gitAdvanced.mjs: набор публичных экспортов не меняется', () => {
  assert.deepEqual(Object.keys(advanced).sort(), ADVANCED_EXPORTS);
});

test('gitAdvancedUi.mjs: набор публичных экспортов не меняется', () => {
  assert.deepEqual(Object.keys(advancedUi).sort(), ADVANCED_UI_EXPORTS);
});

test('ADV_ACTIONS и ADV_INPUTS: значения не меняются (callback_data старых сообщений)', () => {
  assert.deepEqual(advancedUi.ADV_ACTIONS, ADV_ACTIONS);
  assert.deepEqual(advancedUi.ADV_INPUTS, ADV_INPUTS);
});
