/** What /api/founder sends each screen. Money is in cents and times are in seconds. */
export type Screen = 'today' | 'money' | 'people' | 'clients' | 'services' | 'operators' | 'system';

export interface Sum { in: number; refunded: number; disputed: number; fees: number; sent: number; other: number; kept: number; payments: number }
export interface DaySum extends Sum { day: string }
export type NoMoney = { state: 'off' | 'unreachable' };
export interface Need { level: 'urgent' | 'soon'; screen: Exclude<Screen, 'today' | 'people' | 'services'>; text: string; since: number | null; due: number | null; button: string; focus: string | null }
export interface Todo { id: string; text: string; done: boolean; at: number }
export interface RingClient {
  id: string; name: string; on: boolean; ready: boolean; done: number; steps: number; missing: 'paid' | 'facts' | 'owner' | null;
  waiting: number; waiting_kind: string | null; waiting_since: number | null; people: number;
}
export interface Today {
  at: number;
  money: NoMoney | { state: 'on'; currency: string; test: boolean; checked_at: number; complete: boolean; today: Sum; week: Sum; month: Sum; days: DaySum[]; available: number };
  users: { today: number; all: number; open_now: number | null };
  clients: RingClient[];
  system: { backup: { last: number | null; healthy: boolean } | null; errors: number };
  todos: Todo[];
  needs: Need[];
}

export interface Payment { id: string; created: number; cents: number; currency: string; refunded: number; status: string; why: string | null; who: string; what: string; operator?: string | null }
export interface MoneyOn {
  state: 'on'; currency: string; test: boolean; switched_on: boolean; checked_at: number; complete: boolean; other_currencies: string[];
  balance: { available: number; pending: number }; today: Sum; week: Sum; month: Sum; days: DaySum[]; failed: { count: number; cents: number };
  payments: Payment[];
  payouts: { id: string; cents: number; currency: string; status: string; created: number; arrives: number | null; why: string | null }[];
  disputes: { id: string; charge: string; cents: number; currency: string; reason: string; status: string; answer_by: number | null }[];
}
export interface Users {
  today: number; week: number; month: number; all: number; returning: number; signed_in_week: number; open_now: number | null; tests: number;
  days: { day: string; count: number }[]; newest: { name: string; joined: number; last: number | null }[];
}
export interface Client {
  id: string; name: string; type: string; operator: string; since: number; paid: boolean; turned_on: boolean; on: boolean; paid_cents: number;
  steps: { id: string; name: string; done: boolean }[]; ready: boolean; websites: string[]; chat_page: string | null; facts: number;
  waiting: number; waiting_since: number | null; week: { messages: number; people: number }; last_message: number | null; ai: { spent_micros: number; cap_micros: number };
}
export interface Question { id: string; number: number; question: string; kind: string; label: string; since: number; business_id: string; business: string; customer: string }
export interface Services {
  sold: { name: string; count: number; cents: number; month_count: number; month_cents: number }[];
  jobs: { id: string; kind: 'agent' | 'audit'; client: string; operator: string | null; stage: 'unpaid' | 'sold' | 'working' | 'delivered'; next: string; cents: number | null; since: number | null; due: number | null }[];
}
export interface Operator {
  id: string; label: string | null; keys: number; access: boolean; since: number | null; last_used: number | null; clients: number; active_clients: number;
  sales: number; sold_cents: number; share_cents: number; sent_cents: number; waiting_cents: number; last_sale: number | null;
  account: { username: string; ready: boolean } | null; held: string | null;
}
export interface System {
  up_since: number; memory: number; database: number | null; disk: { free: number; size: number } | null;
  backup: { last: number | null; bytes: number | null; healthy: boolean; skipped: boolean; count: number } | null;
  errors: { hour: number; day: number; since: number | null; top: { source: string; text: string; count: number; last: number }[] };
  messages: { stuck: number; failed: number };
  ai: { agents_month_usd: number | null; pool_usd: number | null; site_day_calls: number | null; site_day_usd: number | null };
  switches: { name: string; on: boolean; off: string }[];
}
export interface Done { id: string; title: string; lines: string[]; at: number; status: 'running' | 'done' | 'failed' | 'unclear'; said: string | null; undo: { action: string; input: Record<string, unknown> } | null }
export interface Me { name: string; two_step: boolean; devices: { device_id: string; name: string; added_at: number; used_at: number | null }[] }
