// Проверка защиты сервера на живой системе: собирает вход для hardening.mjs (права процесса, папка данных, песочница).
import { spawnSync } from 'node:child_process';
import { DATA_DIR, ENV_PATH } from './app.mjs';
import { appEnabled } from './app/config.mjs';
import { dataDirModeOf, hardeningChecks } from './hardening.mjs';
import { envAclRisk } from './protect.mjs';
import { SANDBOX } from './sandbox.mjs';
import { system32Exe } from './winReg.mjs';

/** Процесс с правами администратора: Windows — `net session`, остальные — uid 0. */
export function processIsAdmin({ platform = process.platform, getuid = process.getuid?.bind(process), run = spawnSync } = {}) {
  if (platform === 'win32') return run(system32Exe('net'), ['session'], { windowsHide: true, stdio: 'ignore' }).status === 0;
  return getuid ? getuid() === 0 : false;
}

/** Чек-лист защиты для текущего сервера. */
export function currentHardening(o = {}) {
  const platform = o.platform ?? process.platform;
  return hardeningChecks({
    platform,
    isAdmin: () => processIsAdmin({ platform }),
    sandbox: SANDBOX,
    appEnabled: appEnabled(),
    dataDirMode: dataDirModeOf(DATA_DIR, platform),
    windowsProtected: platform === 'win32' ? !envAclRisk(DATA_DIR) && !envAclRisk(ENV_PATH) : null,
    ...o,
  });
}
