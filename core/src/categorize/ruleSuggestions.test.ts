import { describe, expect, it } from 'vitest';
import { parseRuleList, ruleDraft, suggestRulesFromHistory, type DecidedTxn } from './ruleSuggestions';
import type { Rule } from './types';

function txn(merchant: string, classification: DecidedTxn['classification'], categoryId: number | null, date = '2026-03-01', amountCents = -1000): DecidedTxn {
  return { merchant, description: merchant, classification, categoryId, date, amountCents, accountId: 1, state: null, city: null };
}

const CATS = [
  { id: 1, name: 'Airfare', aliases: ['Travel: airfare'] },
  { id: 2, name: 'Software & subscriptions', aliases: [] },
  { id: 3, name: 'Meals (50%)', aliases: ['Meals'] },
  { id: 4, name: 'Travel', aliases: [] },
];

describe('suggestRulesFromHistory', () => {
  it('suggests a rule when the same merchant was always categorized the same way', () => {
    const s = suggestRulesFromHistory(
      [txn('Delta', 'business', 1, '2026-01-02'), txn('DELTA', 'business', 1, '2026-02-05'), txn('Delta', 'business', 1, '2026-03-09')],
      [],
    );
    expect(s).toEqual([
      { merchant: 'DELTA', classification: 'business', categoryId: 1, count: 3, total: 3, amountCents: 3000, lastDate: '2026-03-09' },
    ]);
  });

  it('skips merchants seen once, mixed choices, splits and uncategorized business', () => {
    const s = suggestRulesFromHistory(
      [
        txn('Once Only', 'business', 2),
        txn('Target', 'business', 2), txn('Target', 'personal', null), txn('Target', 'personal', null),
        { ...txn('Verizon', 'business', 2), isSplit: true }, { ...txn('Verizon', 'business', 2), isSplit: true },
        txn('Mystery', 'business', null), txn('Mystery', 'business', null),
        txn('Netflix', 'personal', null), txn('Netflix', 'personal', null),
      ],
      [],
    );
    expect(s.map((x) => x.merchant)).toEqual(['NETFLIX']);
    expect(s[0]!.classification).toBe('personal');
  });

  it('tolerates one odd choice among many (90% agreement)', () => {
    const many = Array.from({ length: 10 }, () => txn('Adobe', 'business', 2));
    expect(suggestRulesFromHistory([...many, txn('Adobe', 'personal', null)], [])).toHaveLength(1);
    expect(suggestRulesFromHistory([...many.slice(0, 3), txn('Adobe', 'personal', null)], [])).toHaveLength(0);
  });

  it('leaves out merchants an existing rule already handles', () => {
    const existing: Rule = {
      id: 1, name: 'Delta', priority: 100, enabled: true, autoConfirm: true,
      conditions: { match: 'all', items: [{ field: 'description', op: 'contains', value: 'delta' }] },
      actions: { classification: 'business', categoryId: 1 },
    };
    expect(suggestRulesFromHistory([txn('Delta', 'business', 1), txn('Delta', 'business', 1)], [existing])).toEqual([]);
  });
});

describe('parseRuleList', () => {
  it('reads arrows, tabs, commas and QuickBooks-style wording', () => {
    const out = parseRuleList(
      [
        '# my QuickBooks rules',
        'Delta -> Airfare',
        'ADOBE\tSoftware & Subscriptions',
        'Starbucks, Meals',
        'Description contains "UBER" → Travel',
        'Description starts with SQ *JOE → meals',
        'Netflix -> Personal',
        'Chase autopay -> Transfer',
      ].join('\n'),
      CATS,
    );
    expect(out.map((r) => [r.text, r.op, r.classification, r.categoryId])).toEqual([
      ['Delta', 'contains', 'business', 1],
      ['ADOBE', 'contains', 'business', 2],
      ['Starbucks', 'contains', 'business', 3],
      ['UBER', 'contains', 'business', 4],
      ['SQ *JOE', 'starts_with', 'business', 3],
      ['Netflix', 'contains', 'personal', null],
      ['Chase autopay', 'contains', 'transfer', null],
    ]);
    expect(out.every((r) => !r.error)).toBe(true);
    expect(out[1]!.line).toBe(3);
  });

  it('flags lines it cannot use', () => {
    const out = parseRuleList('just some words\nShell -> Gas money', CATS);
    expect(out[0]!.error).toMatch(/text -> category/);
    expect(out[1]!.error).toMatch(/No category called "Gas money"/);
  });
});

describe('ruleDraft', () => {
  it('uppercases merchant-equals values like "always do this" rules', () => {
    const r = ruleDraft('merchant', 'equals', 'Delta', { classification: 'business', categoryId: 1 }, 'Airfare');
    expect(r.conditions.items[0]!.value).toBe('DELTA');
    expect(r.name).toBe('Delta → Airfare');
    expect(ruleDraft('description', 'contains', 'Uber', {}, 'Travel').conditions.items[0]!.value).toBe('Uber');
  });
});
