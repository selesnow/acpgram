// Что движку разрешить пользователю. who — {admin, level} из identityEnv.

/** Полные права: администратор и уровень «Полный». */
export const hasFullAccess = (who) => Boolean(who && (who.admin || who.level === 'full'));
