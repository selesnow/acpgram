/** Команды и кнопки главного администратора: сотрудники, группы, расход, настройки. */
export const adminFeature = (d) => {
  const toAdminUi = (name) => ({ name, admin: true, menu: true, button: true, run: (st) => d.adminCommand(st.to, `/${name}`) });
  return {
    name: 'admin',
    commands: [
      toAdminUi('active'),
      toAdminUi('users'),
      { name: 'groups', admin: true, menu: (admin) => admin, run: (st) => d.handleGroups(st) },
      toAdminUi('invite'),
      toAdminUi('usage'),
      { name: 'settings', admin: true, menu: (admin) => admin, button: true, run: (st) => d.handleSettings(st) },
    ],
    callbacks: {
      // карточки запросов доступа и групп диалог не заводят: администратор нажимает их где угодно
      adm: { admin: true, stateless: true, run: (_st, cb) => d.onAdminCallback(cb) },
      grp: { admin: true, stateless: true, run: (_st, cb) => d.onGroupsCallback(cb) },
      cfg: { admin: true, run: (st, cb) => d.onSettingsCallback(st, cb) },
    },
    // корни пользователей принимает /settings вместе со своими ожиданиями
    inputs: {
      userRootNew: { viaSettings: true },
      userRootPath: { viaSettings: true },
    },
  };
};
