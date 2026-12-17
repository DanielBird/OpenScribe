import base from './playwright.config';
export default { ...base, reporter: [['list']], projects: base.projects!.map((p) => ({ ...p, use: { ...p.use, channel: 'msedge' } })) };
