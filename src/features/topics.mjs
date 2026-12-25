/** Темы личного чата: /topics и предложение тем от агента. */
export const topicsFeature = (d) => ({
  name: 'topics',
  commands: [{ name: 'topics', menu: (admin) => admin || d.topicsSupport.enabled, button: true, run: (st) => d.handleTopics(st) }],
  callbacks: {
    tpc: { command: null, run: (st, cb) => d.onTopicsCallback(st, cb) },
    tpo: { command: null, run: (st, cb) => d.onTopicOfferCallback(st, cb) },
  },
});
