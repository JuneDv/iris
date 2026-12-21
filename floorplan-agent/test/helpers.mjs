import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
export const loadBrief = () => read('brief.json');
export const loadPlan = () => read('reference-plan.json');
export const space = (plan, id) => plan.levels.flatMap((l) => l.spaces).find((s) => s.id === id);
export const codes = (review, level) => review.issues.filter((i) => !level || i.level === level).map((i) => i.code);
