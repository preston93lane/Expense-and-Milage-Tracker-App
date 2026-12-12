import { matchCategoryLabel } from '../categories';
import { ruleMatches } from './rules';
import type { Classification, Rule, RuleActions, RuleOp, TxnFacts } from './types';

/** One reviewed transaction, as history for rule suggestions. */
export interface DecidedTxn extends TxnFacts {
  classification: Classification | null;
  categoryId: number | null;
  /** Split transactions are skipped: a single rule can't express "60% business" reliably. */
  isSplit?: boolean;
}

export interface RuleSuggestion {
  merchant: string;
  classification: Classification;
  categoryId: number | null;
  /** How many reviewed transactions agree with this choice. */
  count: number;
  /** All reviewed transactions for the merchant (agreeing or not). */
  total: number;
  /** Total money of the agreeing transactions, absolute cents. */
  amountCents: number;
  lastDate: string;
}

export interface SuggestOptions {
  /** Minimum number of agreeing transactions (default 2). */
  minCount?: number;
  /** Minimum share of the merchant's transactions that must agree (default 0.9). */
  minAgreement?: number;
}

/**
 * Turn consistent history ("you always put DELTA in Airfare") into rule
 * suggestions. Merchants already handled by an existing rule are skipped,
 * as are merchants where you chose differently over time.
 */
export function suggestRulesFromHistory(
  history: DecidedTxn[],
  existingRules: Rule[],
  opts: SuggestOptions = {},
): RuleSuggestion[] {
  const minCount = opts.minCount ?? 2;
  const minAgreement = opts.minAgreement ?? 0.9;
  const byMerchant = new Map<string, DecidedTxn[]>();
  for (const t of history) {
    if (!t.classification || t.isSplit) continue;
    const key = t.merchant.trim().toUpperCase();
    if (!key) continue;
    const list = byMerchant.get(key) ?? [];
    list.push(t);
    byMerchant.set(key, list);
  }

  const out: RuleSuggestion[] = [];
  for (const [merchant, txns] of byMerchant) {
    if (txns.some((t) => existingRules.some((r) => ruleMatches(r, t)))) continue;
    const votes = new Map<string, DecidedTxn[]>();
    for (const t of txns) {
      // A business transaction with no category isn't a usable choice yet.
      if (t.classification === 'business' && !t.categoryId) continue;
      const k = `${t.classification}|${t.classification === 'business' ? t.categoryId : ''}`;
      votes.set(k, [...(votes.get(k) ?? []), t]);
    }
    let best: DecidedTxn[] = [];
    for (const v of votes.values()) if (v.length > best.length) best = v;
    if (best.length < minCount || best.length / txns.length < minAgreement) continue;
    const first = best[0]!;
    out.push({
      merchant,
      classification: first.classification!,
      categoryId: first.classification === 'business' ? first.categoryId : null,
      count: best.length,
      total: txns.length,
      amountCents: best.reduce((s, t) => s + Math.abs(t.amountCents), 0),
      lastDate: best.reduce((d, t) => (t.date > d ? t.date : d), ''),
    });
  }
  return out.sort((a, b) => b.count - a.count || a.merchant.localeCompare(b.merchant));
}

/** One line of a typed or pasted rule list, e.g. "Delta -> Airfare". */
export interface ParsedRuleLine {
  line: number;
  text: string;
  op: Extract<RuleOp, 'contains' | 'equals' | 'starts_with'>;
  categoryLabel: string;
  classification: Classification | null;
  categoryId: number | null;
  error?: string;
}

const SEPARATORS = [/\s*(?:->|→|=>)\s*/, /\t+/, /\s*,\s*/, /\s+:\s+/];

/**
 * Parse a rule list: one rule per line, "<text> -> <category>". Also accepts
 * tab- or comma-separated lines (pasted from a spreadsheet) and QuickBooks-ish
 * wording such as `Description contains "UBER" → Travel`. A category of
 * "Personal" or "Transfer" sets that instead of a business category.
 */
export function parseRuleList(
  input: string,
  categories: { id: number; name: string; aliases?: string[] }[],
): ParsedRuleLine[] {
  const out: ParsedRuleLine[] = [];
  input.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    let parts: string[] | null = null;
    for (const sep of SEPARATORS) {
      const p = line.split(sep).map((s) => s.trim()).filter(Boolean);
      if (p.length >= 2) {
        parts = [p.slice(0, -1).join(' '), p[p.length - 1]!];
        break;
      }
    }
    if (!parts) {
      out.push({ line: i + 1, text: line, op: 'contains', categoryLabel: '', classification: null, categoryId: null,
        error: 'Write it as: text -> category' });
      return;
    }
    let [left, categoryLabel] = parts as [string, string];
    let op: ParsedRuleLine['op'] = 'contains';
    const m = /^(?:if\s+)?(?:the\s+)?(?:bank\s+)?(?:description|merchant|name|payee)?\s*(contains|includes|is exactly|is|equals|starts with|begins with)\s+(.+)$/i.exec(left);
    if (m) {
      const verb = m[1]!.toLowerCase();
      op = verb === 'starts with' || verb === 'begins with' ? 'starts_with' : verb === 'contains' || verb === 'includes' ? 'contains' : 'equals';
      left = m[2]!;
    }
    const text = left.replace(/^["'“”]+|["'“”]+$/g, '').trim();
    categoryLabel = categoryLabel.replace(/^(?:then\s+)?(?:categori[sz]e\s+(?:as|to)\s+|category\s*[:=]?\s*)/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '').trim();
    let classification: Classification | null = null;
    let categoryId: number | null = null;
    if (/^personal$/i.test(categoryLabel)) classification = 'personal';
    else if (/^(transfer|credit card payment|transfers?)$/i.test(categoryLabel)) classification = 'transfer';
    else {
      categoryId = matchCategoryLabel(categoryLabel, categories);
      if (categoryId) classification = 'business';
    }
    const entry: ParsedRuleLine = { line: i + 1, text, op, categoryLabel, classification, categoryId };
    if (text.length < 2) entry.error = 'The text to look for is too short';
    else if (!classification) entry.error = `No category called "${categoryLabel}" — pick one`;
    out.push(entry);
  });
  return out;
}

/** The rule to create for a suggestion or a parsed line. */
export function ruleDraft(
  field: 'merchant' | 'description',
  op: RuleOp,
  value: string,
  actions: RuleActions,
  label: string,
): Omit<Rule, 'id'> {
  return {
    name: `${value} → ${label}`,
    priority: 100,
    enabled: true,
    autoConfirm: true,
    conditions: { match: 'all', items: [{ field, op, value: field === 'merchant' && op === 'equals' ? value.toUpperCase() : value }] },
    actions,
  };
}
