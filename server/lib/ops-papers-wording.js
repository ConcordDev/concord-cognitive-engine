// What customers read about quotes, bills, follow-ups and reviews, in each language. Written here
// so the AI never words an amount or a promise.
import { ownerMessage } from "./ops-agent-wording.js";

const W = {
  en: {
    quote: "Quote", bill: "Bill", total: "Total",
    until: (d) => `Good until ${d}. To go ahead, write yes.`,
    due: (d, how) => `Please pay by ${d}. How to pay: ${how}`,
    late: (ref, sum, d, how) => `A friendly reminder: bill ${ref} for ${sum} was due ${d}. How to pay: ${how}\n\nAlready paid? Write "I paid".`,
    thanks: (shop, ref, sum) => `Thank you! ${shop} got your ${sum} for bill ${ref}.`,
    yes: (ref, sum) => `Great, you said yes to quote ${ref} for ${sum}. I've let them know.`,
    agree: "They'll agree a time with you.",
    no: (ref) => `Okay, I've let them know you don't want quote ${ref}.`,
    paid: (ref) => `Thank you. I've asked them to check that the money for bill ${ref} came in.`,
    asked: "I've asked them for a quote. I'll send it here when it's ready.",
    gone: (ref) => `Please ignore bill ${ref}. You don't owe anything for it.`,
    review: (url) => `Thanks for choosing us! If you have a minute, an honest review helps us a lot: ${url}`,
    chase: ["Hi! You asked us about our services. Would you like to go ahead? Just reply here.", "Hi! Just checking in. If you have any questions, ask me here.", "Hi! This is my last message about it. If you'd like to go ahead later, just write here."],
    stop: "To get no more of these, write stop.",
  },
  es: {
    quote: "Presupuesto", bill: "Factura", total: "Total",
    until: (d) => `Válido hasta el ${d}. Para aceptarlo, escriba sí.`,
    due: (d, how) => `Por favor, pague antes del ${d}. Cómo pagar: ${how}`,
    late: (ref, sum, d, how) => `Un recordatorio amable: la factura ${ref} de ${sum} vencía el ${d}. Cómo pagar: ${how}\n\n¿Ya pagó? Escriba "ya pagué".`,
    thanks: (shop, ref, sum) => `¡Gracias! ${shop} recibió sus ${sum} de la factura ${ref}.`,
    yes: (ref, sum) => `Perfecto, aceptó el presupuesto ${ref} de ${sum}. Ya les avisé.`,
    agree: "Ellos acordarán una hora con usted.",
    no: (ref) => `De acuerdo, les avisé que no quiere el presupuesto ${ref}.`,
    paid: (ref) => `Gracias. Les pedí que confirmen que llegó el dinero de la factura ${ref}.`,
    asked: "Les pedí un presupuesto. Se lo enviaré aquí cuando esté listo.",
    gone: (ref) => `Por favor, ignore la factura ${ref}. No debe nada por ella.`,
    review: (url) => `¡Gracias por elegirnos! Si tiene un minuto, una reseña sincera nos ayuda mucho: ${url}`,
    chase: ["¡Hola! Nos preguntó por nuestros servicios. ¿Quiere seguir adelante? Responda aquí.", "¡Hola! Solo quería saber cómo va. Si tiene alguna pregunta, escríbame aquí.", "¡Hola! Este es mi último mensaje sobre esto. Si más adelante le interesa, escriba aquí."],
    stop: "Para no recibir más de estos mensajes, escriba parar.",
  },
  fr: {
    quote: "Devis", bill: "Facture", total: "Total",
    until: (d) => `Valable jusqu'au ${d}. Pour l'accepter, écrivez oui.`,
    due: (d, how) => `Merci de payer avant le ${d}. Comment payer : ${how}`,
    late: (ref, sum, d, how) => `Petit rappel : la facture ${ref} de ${sum} était à payer pour le ${d}. Comment payer : ${how}\n\nDéjà payée ? Écrivez « j'ai payé ».`,
    thanks: (shop, ref, sum) => `Merci ! ${shop} a bien reçu ${sum} pour la facture ${ref}.`,
    yes: (ref, sum) => `Parfait, vous avez accepté le devis ${ref} de ${sum}. Je les ai prévenus.`,
    agree: "Ils conviendront d'un horaire avec vous.",
    no: (ref) => `D'accord, je leur ai dit que vous ne voulez pas du devis ${ref}.`,
    paid: (ref) => `Merci. Je leur ai demandé de vérifier que l'argent de la facture ${ref} est arrivé.`,
    asked: "Je leur ai demandé un devis. Je vous l'enverrai ici dès qu'il sera prêt.",
    gone: (ref) => `Ne tenez pas compte de la facture ${ref}. Vous ne devez rien pour celle-ci.`,
    review: (url) => `Merci de nous avoir choisis ! Si vous avez une minute, un avis sincère nous aide beaucoup : ${url}`,
    chase: ["Bonjour ! Vous nous avez posé une question sur nos services. Souhaitez-vous continuer ? Répondez ici.", "Bonjour ! Je viens aux nouvelles. Si vous avez des questions, posez-les ici.", "Bonjour ! C'est mon dernier message à ce sujet. Si cela vous intéresse plus tard, écrivez ici."],
    stop: "Pour ne plus recevoir ces messages, écrivez arrêtez.",
  },
  pt: {
    quote: "Orçamento", bill: "Fatura", total: "Total",
    until: (d) => `Válido até ${d}. Para aceitar, escreva sim.`,
    due: (d, how) => `Por favor, pague até ${d}. Como pagar: ${how}`,
    late: (ref, sum, d, how) => `Um lembrete: a fatura ${ref} de ${sum} venceu em ${d}. Como pagar: ${how}\n\nJá pagou? Escreva "já paguei".`,
    thanks: (shop, ref, sum) => `Obrigado! ${shop} recebeu ${sum} da fatura ${ref}.`,
    yes: (ref, sum) => `Ótimo, você aceitou o orçamento ${ref} de ${sum}. Já avisei a equipe.`,
    agree: "Eles vão combinar um horário com você.",
    no: (ref) => `Tudo bem, avisei que você não quer o orçamento ${ref}.`,
    paid: (ref) => `Obrigado. Pedi para confirmarem que o dinheiro da fatura ${ref} chegou.`,
    asked: "Pedi um orçamento para você. Envio aqui assim que estiver pronto.",
    gone: (ref) => `Por favor, ignore a fatura ${ref}. Você não deve nada por ela.`,
    review: (url) => `Obrigado por nos escolher! Se tiver um minuto, uma avaliação sincera nos ajuda muito: ${url}`,
    chase: ["Olá! Você nos perguntou sobre nossos serviços. Quer seguir em frente? Responda aqui.", "Olá! Só passando para saber. Se tiver alguma dúvida, pergunte aqui.", "Olá! Esta é minha última mensagem sobre isso. Se quiser mais tarde, escreva aqui."],
    stop: "Para não receber mais estas mensagens, escreva pare.",
  },
  zh: {
    quote: "报价", bill: "账单", total: "合计",
    until: (d) => `有效期至${d}。如果同意，请回复“好的”。`,
    due: (d, how) => `请在${d}前付款。付款方式：${how}`,
    late: (ref, sum, d, how) => `温馨提醒：账单 ${ref}，金额 ${sum}，已于${d}到期。付款方式：${how}\n\n已经付款了？请回复“已付款”。`,
    thanks: (shop, ref, sum) => `谢谢！${shop} 已收到账单 ${ref} 的 ${sum}。`,
    yes: (ref, sum) => `好的，您已接受报价 ${ref}，金额 ${sum}。我已通知他们。`,
    agree: "他们会与您约定时间。",
    no: (ref) => `好的，我已告诉他们您不需要报价 ${ref}。`,
    paid: (ref) => `谢谢。我已请他们确认账单 ${ref} 的款项是否到账。`,
    asked: "我已请他们报价，准备好后会在这里发给您。",
    gone: (ref) => `请忽略账单 ${ref}，您无需为此付款。`,
    review: (url) => `感谢您选择我们！如果您有时间，您的真实评价对我们很有帮助：${url}`,
    chase: ["您好！您咨询过我们的服务，想继续吗？直接在这里回复即可。", "您好！想问问您考虑得怎么样。有任何问题都可以在这里问我。", "您好！这是我最后一次就此事联系您。以后需要时，随时在这里留言。"],
    stop: "如果不想再收到这类消息，请回复“停止”。",
  },
  vi: {
    quote: "Báo giá", bill: "Hóa đơn", total: "Tổng cộng",
    until: (d) => `Có hiệu lực đến ${d}. Nếu đồng ý, hãy trả lời "đồng ý".`,
    due: (d, how) => `Vui lòng thanh toán trước ${d}. Cách thanh toán: ${how}`,
    late: (ref, sum, d, how) => `Xin nhắc nhẹ: hóa đơn ${ref} số tiền ${sum} đã đến hạn ${d}. Cách thanh toán: ${how}\n\nĐã thanh toán? Hãy trả lời "đã trả".`,
    thanks: (shop, ref, sum) => `Cảm ơn bạn! ${shop} đã nhận ${sum} cho hóa đơn ${ref}.`,
    yes: (ref, sum) => `Tuyệt vời, bạn đã đồng ý báo giá ${ref} với ${sum}. Tôi đã báo cho họ.`,
    agree: "Họ sẽ hẹn giờ với bạn.",
    no: (ref) => `Vâng, tôi đã báo là bạn không cần báo giá ${ref}.`,
    paid: (ref) => `Cảm ơn bạn. Tôi đã nhờ họ kiểm tra tiền của hóa đơn ${ref}.`,
    asked: "Tôi đã nhờ họ báo giá. Tôi sẽ gửi tại đây khi có.",
    gone: (ref) => `Vui lòng bỏ qua hóa đơn ${ref}. Bạn không cần trả khoản này.`,
    review: (url) => `Cảm ơn bạn đã chọn chúng tôi! Nếu có chút thời gian, một đánh giá chân thật sẽ giúp chúng tôi rất nhiều: ${url}`,
    chase: ["Xin chào! Bạn đã hỏi về dịch vụ của chúng tôi. Bạn có muốn tiếp tục không? Hãy trả lời tại đây.", "Xin chào! Tôi chỉ hỏi thăm thôi. Nếu có câu hỏi, hãy hỏi tôi tại đây.", "Xin chào! Đây là tin nhắn cuối của tôi về việc này. Nếu sau này cần, hãy nhắn tại đây."],
    stop: "Để không nhận thêm những tin này, hãy trả lời \"dừng lại\".",
  },
};
export const PAPER_LANGUAGES = Object.keys(W);
export const sayPaper = (lang) => W[lang] || W.en;

/** A date as people write it in that language. */
export const dayIn = (lang, day) => new Intl.DateTimeFormat(W[lang] ? (lang === "en" ? "en-US" : lang) : "en-US", { timeZone: "UTC", month: "long", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
/** One of the three follow-ups, signed by the shop, with the way to stop them. */
export const chaseText = (lang, shop, step) => { const w = sayPaper(lang); return `${ownerMessage(lang, shop, w.chase[step])}\n\n${w.stop}`; };
export const reviewText = (lang, shop, url) => { const w = sayPaper(lang); return `${ownerMessage(lang, shop, w.review(url))}\n\n${w.stop}`; };

// ── What they write back ────────────────────────────────────────────────────

const plain = (text) => String(text ?? "").normalize("NFC").trim();
const SAYS_YES = /^\W*(?:s[ií]|claro|de acuerdo|acepto|adelante|oui|d['’]accord|j['’]accepte|sim|aceito|pode ser|đồng ý|vâng|được|có)(?:[,\s]+(?:por favor|gracias|merci|s['’]il vous pla[iî]t|obrigad[oa]))?(?!\p{L})\W*$|^\s*(?:好的?|可以|同意|是的?|行)[\s。！!]*$/iu;
const SAYS_NO = /^\W*(?:no,? gracias|non(?:,? merci)?|n[aã]o(?:,? obrigad[oa])?|không(?:,? cảm ơn)?)(?!\p{L})\W*$|^\s*(?:不用了?|不要|不了|不)[\s。！!]*$/iu;
export const yesAbroad = (text) => SAYS_YES.test(plain(text));
export const noAbroad = (text) => SAYS_NO.test(plain(text));
const PAID = /^\W*(?:(?:hi|hey|hello|ok|okay|yes)[,.!\s]+)?(?:(?:i|we)(?:['’]?ve| have)?\s+)?(?:just |already |now )?(?:paid|sent (?:it|you (?:the )?(?:money|payment)|(?:the |my )?(?:money|payment)))\b(?!.*\?)[^?]{0,80}$|^\W*(?:the )?(?:payment|money)(?:['’]?s| is| was| has been)? sent\b|^\W*(?:ya )?(?:lo )?(?:pagu[eé]|he pagado)|^\W*j['’]ai (?:déjà )?payé|^\W*(?:já )?paguei|^\s*(?:我)?(?:已经?付款?了?|付了|付过了)|^\W*(?:tôi )?đã (?:trả|thanh toán)/iu;
const NOT_PAID = /\b(?:not|haven['’]?t|never|didn['’]?t|too much|twice|wrong|but|refund)\b/i;
export const saysPaid = (text) => PAID.test(plain(text)) && !NOT_PAID.test(text);
