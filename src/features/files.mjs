const textInput = (d) => ({ devOnly: true, text: (st, text, { messageId }) => d.onFileInput(st, text, { messageId }) });

/** /files: файлы проекта в обход агента. */
export const filesFeature = (d) => ({
  name: 'files',
  commands: [{ name: 'files', menu: true, button: true, run: (st) => d.handleFiles(st) }],
  callbacks: { fl: { command: 'files', run: (st, cb) => d.onFilesCallback(st, cb) } },
  inputs: {
    fileName: textInput(d),
    fileContent: textInput(d),
    fileUpload: { devOnly: true, file: (...args) => d.onFileUpload(...args) },
  },
  // хвост длинного секрета из /files не должен достаться никому: проверка синхронная, до любого ожидания
  intercept: (st, { messageId, appUser }) => (!appUser && d.isFileTail(st) ? d.swallowFileTail(st, messageId) : null),
});
