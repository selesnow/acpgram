// Что пользователю разрешено самому: менять проект и настройки движков в обход агента и его подтверждений, входить в движок,
// получать подсказки. Экраны спрашивают здесь, а не собирают ответ из роли, уровня и настройки папки.
import { canUseEngine } from './access.mjs';
import { db, isAppUser } from './ctx.mjs';
import { keyOnly, supportsPersonal } from './engineAuth.mjs';
import { isAdmin, ownsRoot, topicsOn } from './state.mjs';

const writesByLevel = (userId) => ['normal', 'full'].includes(db.getUser(userId)?.level);

/**
 * Может ли пользователь менять проект: класть и удалять файлы, выполнять пишущие действия git. Администратор — всегда;
 * сотрудник — в личном пространстве, а в общем корне — если его уровень разрешает агенту менять файлы («Обычный», «Полный»).
 */
export const canModifyProject = (userId) => isAdmin(userId) || ownsRoot(userId) || writesByLevel(userId);

/** Может ли пользователь создавать и клонировать проекты: администратор и хозяин личной папки. */
export const canCreateProject = (userId) => isAdmin(userId) || ownsRoot(userId);

/**
 * Может ли пользователь класть в проект настройки движков (.claude/, .gemini/, opencode.json…): в них бывают хуки и
 * серверы MCP, которые агент выполнит. Уровню «Чтение» это превратило бы чтение в запуск команд (SEC-08),
 * поэтому — только администратор и уровни, при которых агент и так меняет файлы и запускает команды.
 */
export const canEditEngineConfig = (userId) => isAdmin(userId) || writesByLevel(userId);

/** Входит ли пользователь в движок под своей учётной записью или ключом: все, кроме администратора. */
export const usesPersonalSignIn = (userId, engine) => !isAdmin(userId) && supportsPersonal(engine);

/** Может ли пользователь начать вход в движок: личный вход — только в выданном ему движке. */
export const canLoginToEngine = (userId, engine) => !usesPersonalSignIn(userId, engine) || canUseEngine(userId, engine.id);

/** Может ли пользователь прислать боту свой ключ API (у движка нет входа в учётную запись). */
export const canEnterKey = (userId, engine) => keyOnly(engine) && !isAdmin(userId) && canUseEngine(userId, engine.id);

/** Получает ли пользователь подсказки гигиены контекста и предложения новых тем: приложение в режиме «диалоги». */
export const canUseHygiene = (userId) => isAppUser(userId) && topicsOn(userId);

// Управление ботом. Сейчас всё это — только администратору; фича называет действие, а не роль.

/** Может ли менять настройки самого бота в Telegram (темы, группы) и видеть админские кнопки. */
export const canManageBot = (userId) => isAdmin(userId);

/** Может ли добавлять, переименовывать и удалять свои серверы git. */
export const canManageGitHosts = (userId) => isAdmin(userId);

/** Может ли входить в общий (серверный) вход движка. */
export const canManageSharedSignIn = (userId) => isAdmin(userId);

/** Может ли видеть и менять чужие подписки расписания. */
export const canManageAllSchedules = (userId) => isAdmin(userId);

/** Видит ли, какому сотруднику принадлежит папка в навигации по проектам. */
export const canSeeFolderOwners = (userId) => isAdmin(userId);

/** Доступны ли пользователю только выданные ему движки (остальные — по просьбе администратору). */
export const limitedToGrantedEngines = (userId) => !isAdmin(userId);

/** Может ли вести чужие и общие шаблоны: делиться своими, менять и удалять любые. */
export const canManageTemplates = (userId) => isAdmin(userId);

/** Может ли менять карточки других пользователей (папка проектов и другие настройки доступа). */
export const canManageUsers = (userId) => isAdmin(userId);
