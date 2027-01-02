// What a client's agent does to a customer's words before anything is saved, sent to the AI or
// passed to the owner: blank card and ID numbers, find contact details, and sort by urgency.
// Plain rules, no AI, so the result is the same every time.

const OTHER_DIGITS = /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\uFF10-\uFF19]/g;
const ZEROS = [0x0660, 0x06f0, 0x0966, 0xff10];
const plainDigits = (s) => s.replace(OTHER_DIGITS, (c) => {
  const cp = c.codePointAt(0);
  return String(cp - ZEROS.find((z) => cp >= z && cp < z + 10));
});

// The last digit of a card number checks the rest: every second digit from the end counts double.
const luhn = (number) => [...number].reverse().reduce((sum, c, i) => {
  const n = Number(c) * (i % 2 ? 2 : 1);
  return sum + (n > 9 ? n - 9 : n);
}, 0) % 10 === 0;
const CARD_LENGTHS = [[/^4/, [16, 13, 19]], [/^(?:5[1-5]|2[2-7])/, [16]], [/^3[47]/, [15]], [/^3[0689]/, [14]], [/^6/, [16, 17, 18, 19]]];
const CARD = "[card number removed]";

function blankCards(text) {
  const out = [];
  let from = 0, found = false;
  // Runs of digits with only small gaps between them.
  for (const run of text.matchAll(/\d(?:[\s.\-\u2013\u2014_*]{0,3}\d){12,}/g)) {
    const at = [...run[0].matchAll(/\d/g)].map((m) => m.index);
    const digits = at.map((i) => run[0][i]).join("");
    for (let i = 0; i + 13 <= digits.length;) {
      const startsGroup = i === 0 || at[i] - at[i - 1] > 1;
      const rest = digits.slice(i);
      const lengths = startsGroup ? CARD_LENGTHS.find(([re]) => re.test(rest))?.[1] || [] : [];
      const endsGroup = (n) => i + n === digits.length || at[i + n] - at[i + n - 1] > 1;
      const fits = lengths.filter((n) => i + n <= digits.length && endsGroup(n));
      // A mistyped card is still a card: 15 or 16 digits in the right shape are blanked anyway.
      const n = fits.find((k) => luhn(rest.slice(0, k))) || fits.find((k) => k === 16 || k === 15);
      if (!n) { i++; continue; }
      out.push(text.slice(from, run.index + at[i]), CARD);
      from = run.index + at[i + n - 1] + 1;
      i += n;
      found = true;
    }
  }
  out.push(text.slice(from));
  return [out.join(""), found];
}

/**
 * Blank card numbers, security codes, Social Security numbers, bank numbers and passwords.
 * @returns {{ text: string, removed: string[] }}
 */
export function blankSensitive(raw) {
  let text = plainDigits(String(raw ?? "").normalize("NFC"));
  const removed = new Set();
  const swap = (re, what, name) => { text = text.replace(re, (...m) => { removed.add(name); return typeof what === "function" ? what(...m) : what; }); };
  const [noCards, hadCard] = blankCards(text);
  text = noCards;
  if (hadCard) {
    removed.add("card");
    // The expiry date and code typed straight after it.
    text = text.replace(/(\[card number removed\])(?:\W{0,4}(?:exp\w*\.?\W{0,3})?(?:0?[1-9]|1[0-2])\s*[/-]\s*(?:20)?\d{2}\b)?(?:\W{1,4}(?:(?:cvv2?|cvc2?|cid|code)\W{0,3})?\d{3,4}\b)?/gi, "$1");
    text = text.replace(/\bexp(?:iry|ires|iration)?(?: date)?\W{0,3}(?:0?[1-9]|1[0-2])\s*[/-]\s*(?:20)?\d{2}\b/gi, "[expiry removed]");
  }
  swap(/\b(cvv2?|cvc2?|security code|codigo de seguridad|código de seguridad)\b(\W{0,3}(?:is|es|number)?\W{0,3})\d{3,4}\b/gi, "[security code removed]", "card");
  swap(/(?<![\d-])(?!000|666|9\d\d)\d{3}([-. ])(?!00)\d{2}\1(?!0000)\d{4}(?![\d-])/g, "[ID number removed]", "id");
  swap(/\b(ssn|itin|social(?: security)?(?: number| no\.?| #)?|seguro social)\b(\D{0,20})\d{3}\D?\d{2}\D?\d{4}(?!\d)/gi, (_m, word) => `${word} [ID number removed]`, "id");
  swap(/\b(routing|bank account)( number| no\.?| #)?(\D{0,12})\d{6,17}(?!\d)/gi, (_m, word) => `${word} [number removed]`, "bank");
  swap(/\b(password|passcode|contraseña|mot de passe)\b(\s*(?:is|es|est|:|=)\s*)\S+/gi, (_m, word) => `${word} [removed]`, "password");
  return { text, removed: [...removed] };
}

// ── Contact details ─────────────────────────────────────────────────────────

const PHONES = [
  /(?<![\d+])\+\d{1,3}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){1,5}\d{2,4}(?!\d)/,
  /(?<![\d$€£.])(?:1[\s.-]?)?\(?[2-9]\d{2}\)?[\s.-]{0,2}\d{3}[\s.-]?\d{4}(?!\d)/,
  /(?<![\d$€£.\-/])[2-9]\d{2}[-.]\d{4}(?![\d\-/])/,
];
const EMAIL = /[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const NAME = /(?:\bmy name is|\bmy name['’]s|\bme llamo|\bmi nombre es|\bje m['’]appelle|\bmeu nome é|\bme chamo)\s+(\p{L}[\p{L}'’-]{1,30}(?:\s+\p{Lu}[\p{L}'’-]{1,30})?)/iu;

export function cleanPhone(raw) {
  const s = String(raw ?? "").trim().slice(0, 40);
  const digits = s.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? s.replace(/[^\d+().\-\s]/g, "").trim() : null;
}

/** Contact details a customer typed. Only what is really there; nothing is guessed. */
export function findContact(raw) {
  const text = String(raw ?? "");
  const out = {};
  const email = EMAIL.exec(text)?.[0];
  if (email) out.email = email.slice(0, 200);
  for (const re of PHONES) {
    const phone = cleanPhone(re.exec(text.replace(EMAIL, " "))?.[0]);
    if (phone) { out.phone = phone; break; }
  }
  const name = NAME.exec(text)?.[1];
  if (name) out.name = name.trim().slice(0, 80);
  return out;
}

/** The same text without phone numbers and email addresses. */
export const withoutContact = (raw) => PHONES.reduce((s, re) => s.replace(new RegExp(re, "g"), "[phone]"), String(raw ?? "").replace(new RegExp(EMAIL, "g"), "[email]"));

// ── What kind of message it is ──────────────────────────────────────────────

const KINDS = [
  ["emergency", /\b(?:emergency|on fire|gas leak|smell gas|flooding|bleeding|unconscious|not breathing|can['’]?t breathe|chest pain|electrocuted|overdose|call 911|emergencia|incendio|fuga de gas|urgence|incendie|emergência)\b/i],
  ["complaint", /\b(?:complain\w*|refund\w*|money back|damaged?|scratch\w*|broke(?:n)?|ruined|terrible|horrible|awful|worst|unacceptable|disgusting|rude|never showed(?: up)?|(?:nobody|no one|no-one) (?:came|showed(?: up)?|turned up)|no[- ]show(?:ed)?|didn['’]?t show|ripped off|scam\w*|overcharged|charged (?:me )?twice|double[- ]charged|lawyer|attorney|sue|suing|chargeback|bbb|injur\w*|got hurt|allergic reaction|food poisoning|queja|reembolso|dañad\w+|devolución|plainte|remboursement|abîmé\w*|reclamação)\b|\b(?:not happy|unhappy|upset|angry|furious) (?:with|about|at)\b|\bsick (?:from|after)\b/i],
  ["callback", /\b(?:call|ring|phone|text|contact|email|reach|message) (?:me|us|him|her|my \w+)\b|\b(?:have|ask|tell|get|let) (?:him|her|them|someone|somebody|the owner|the manager|a person|a human)\b|\b(?:talk|speak) (?:to|with) (?:a |the |an )?(?:person|human|someone|somebody|owner|manager|agent|real)\b|\b(?:real|actual) (?:person|human)\b|\bpass (?:this|that|it|a message) (?:on|along)\b|\bll[aá]m[ae]me\b|\bhablar con (?:una persona|alguien|el dueño|la dueña|el gerente)\b|\b(?:rappelez|appelez)[- ]moi\b|\bparler (?:à|avec) (?:quelqu['’]un|une personne|le (?:patron|gérant))\b/i],
  ["booking", /\b(?:book|booking|reserve|reservation|appointment|schedule|reschedule|cancel|slot|pencil me|sign me up|come (?:in|by|over)|drop (?:it |her |him |them )?off|bring (?:it|her|him|them|my \w+) (?:in|by|over)|cita|reservar|agendar|cancelar|rendez[- ]vous|réserver|annuler|agendamento|marcar)\b|\blet['’]?s do it\b|\bi['’]?ll take (?:it|one|the|two)\b|\bi want (?:it|that one|to buy|to order)\b/i],
  ["quote", /\b(?:quote|estimate|bid|proposal|bulk|wholesale|commercial account|contract|fleet|hoa|property manage\w+|presupuesto|cotizaci[oó]n|devis|orçamento)\b|\b\d{2,} (?:units|homes|houses|cars|trucks|vehicles|vans|people|guests|employees|locations|doors|windows|rooms)\b/i],
];

// Asking about a refund policy, or for a broken thing to be fixed, is a question.
const ASKING = /\b(?:refund|return|cancell?ation|damage|no[- ]show)s? (?:policy|policies|fee|fees|waiver|deposit)\b|\b(?:do|can|could|will|would) (?:you|u|y['’]?all)(?: guys)?(?: also)? (?:fix|repair|do|handle|replace|remove|take|offer|clean|help with)\b[^.!?]{0,60}\b(?:broken?|damaged?|scratch\w*|ruined)\b|\b(?:broken|damaged|scratched) \w+ (?:repair|replacement|removal)\b/gi;

/** emergency | complaint | callback | booking | quote | question */
export function kindOf(text) {
  const s = String(text ?? "").replace(ASKING, " ");
  for (const [kind, re] of KINDS) if (re.test(s)) return kind;
  const { phone, email } = findContact(s);
  return phone || email ? "callback" : "question";
}

/** Kinds that alert the owner at once instead of waiting to be grouped. */
export const isUrgent = (kind) => kind !== "question";

// ── Language, for the sentences written by code ─────────────────────────────

const WORDS = {
  es: /\b(?:hola|gracias|cu[aá]nto|cu[aá]ndo|d[oó]nde|qu[eé]|est[aá]n?|abiertos?|tienen|puedo|quiero|necesito|para|por favor|mi|una?|el|los|las|buenos|buenas|precio|hacen|y|de|es)\b/gi,
  fr: /\b(?:bonjour|merci|combien|quand|où|vous|êtes|est-ce|ouverts?|je|voudrais|avez|pour|mon|ma|une?|les?|des|s['’]il|prix|faites|et|bonsoir|c['’]est|du)\b/gi,
  pt: /\b(?:olá|obrigad[oa]|quanto|quando|onde|você|vocês|estão|abertos?|tem|posso|quero|preciso|para|meu|minha|uma?|os|as|não|preço|fazem|bom dia|e|custa)\b/gi,
  en: /\b(?:the|you|your|are|is|how|what|when|do|does|can|i|my|for|and|much|have|a|to|it|please|thanks|hi|hello|need|want|on|of|in)\b/gi,
};

const GREETINGS = {
  hola: "es", gracias: "es", "buenos días": "es", "buenos dias": "es", "buenas tardes": "es", "muchas gracias": "es",
  bonjour: "fr", merci: "fr", bonsoir: "fr", salut: "fr", "merci beaucoup": "fr",
  olá: "pt", obrigado: "pt", obrigada: "pt", "bom dia": "pt", "boa tarde": "pt",
};

/** en, es, fr, pt, zh or vi, or null when the text is too short to tell. */
export function languageOf(text) {
  const s = String(text ?? "").normalize("NFC");
  if (/[\u4e00-\u9fff]/.test(s) && !/[\u3040-\u30ff\uac00-\ud7af]/.test(s)) return "zh";
  if (/[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(s)) return "vi";
  const only = s.trim().toLowerCase().replace(/[^\p{L}\s]/gu, "").trim();
  if (GREETINGS[only]) return GREETINGS[only];
  const score = Object.entries(WORDS).map(([lang, re]) => [lang, (s.match(re) || []).length]);
  const en = score.find(([l]) => l === "en")[1];
  const [lang, best] = score.filter(([l]) => l !== "en").sort((a, b) => b[1] - a[1])[0];
  const marks = /[¿¡ñáéíóúàèùâêîôûçãõ]/i.test(s) ? 1 : 0;
  if (best + marks > en && best + marks >= 2) return lang;
  return en ? "en" : null;
}
