/** /project: выбор и создание проекта, навигация по папкам и недавние проекты тем. */
export const projectFeature = (d) => ({
  name: 'project',
  commands: [{ name: 'project', menu: true, button: true, run: (st, arg) => d.handleProject(st, arg) }],
  callbacks: {
    nav: { command: 'project', run: (st, cb) => d.onNavCallback(st, cb) },
    // путь из этой кнопки проверяется по корню нажавшего, поэтому правом на команду она не закрывается
    tpl: { command: null, run: (st, cb) => d.onTopicListCallback(st, cb) },
  },
  inputs: {
    newProject: { devOnly: true, text: (st, text) => d.onProjectNameInput(st, text) },
  },
});
