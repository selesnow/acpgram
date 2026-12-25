// Фичи бота, объявляющие свои команды, кнопки и ожидаемый ввод сами. Модули фич ничего не импортируют: обработчики приходят через d.
// Команды самого диалога (/new, /stop, /help…) объявлены в botRouting.mjs: они и есть маршрутизация.
import { adminFeature } from './admin.mjs';
import { engineFeature } from './engine.mjs';
import { filesFeature } from './files.mjs';
import { gitFeature } from './git.mjs';
import { projectFeature } from './project.mjs';
import { sessionsFeature } from './sessions.mjs';
import { topicsFeature } from './topics.mjs';
import { turnFeature } from './turn.mjs';
import { userFeature } from './user.mjs';

export const allFeatures = (d) => [adminFeature(d), engineFeature(d), projectFeature(d), filesFeature(d), gitFeature(d), topicsFeature(d), sessionsFeature(d), turnFeature(d), userFeature(d)];

/** Префиксы кнопок, которые работают в рабочей группе; остальные там закрыты. */
export const GROUP_CALLBACKS = Object.freeze(allFeatures({}).flatMap((f) => Object.entries(f.callbacks).filter(([, route]) => route.group).map(([prefix]) => prefix)));
