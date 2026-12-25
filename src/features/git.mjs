// Что бот ждёт от пользователя в /git, по группам экранов (по группе экран берёт свои виды: pendingKindsOf).
const INPUT_GROUPS = {
  git: ['gitToken', 'gitSearch', 'gitMessage', 'gitHostUrl', 'gitHostName', 'gitBranch'],
  advanced: [
    'gitBranchNew', 'gitBranchRename', 'gitCommitMessage', 'gitStashMessage', 'gitStashBranch', 'gitTagName', 'gitTagMessage',
    'gitRemoteName', 'gitRemoteUrl', 'gitSubmoduleUrl', 'gitSubmodulePath', 'gitLfsPattern', 'gitIssueTitle', 'gitIssueBody', 'gitIssueComment',
  ],
  publish: ['gitNsSearch', 'gitRepoName', 'gitMrTitle'],
};
const SECRET_INPUTS = new Set(['gitToken']); // в агента и журнал не попадают

const gitInputs = (d) =>
  Object.fromEntries(
    Object.entries(INPUT_GROUPS).flatMap(([group, kinds]) =>
      kinds.map((kind) => [kind, { group, secret: SECRET_INPUTS.has(kind), devOnly: true, text: (st, text, { messageId }) => d.onGitInput(st, text, { messageId }) }]),
    ),
  );

/** /git: аккаунты, клонирование, изменения, ветки, issues, запросы на слияние. */
export const gitFeature = (d) => ({
  name: 'git',
  commands: [{ name: 'git', menu: true, button: true, run: (st) => d.handleGit(st) }],
  callbacks: { gt: { command: 'git', run: (st, cb) => d.onGitCallback(st, cb) } },
  inputs: gitInputs(d),
});
