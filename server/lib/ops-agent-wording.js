// The sentences a client's agent says that must be exactly true: what was passed on, what it
// can't do, what was deleted. Written here in each language so the AI never words them.

const W = {
  en: {
    unknown: "I don't have that information yet.",
    sent: (it) => `I've sent your ${it} to the team and they'll follow up.`,
    saved: (it) => `I've saved your ${it} for the team to review.`,
    it: { question: "question", callback: "message", complaint: "message", emergency: "message", booking: "booking request", quote: "quote request", media: "file" },
    complaint: "I'm sorry about that.",
    emergency: "If anyone is in danger, call 911 or your local emergency number now.",
    phone: "If you'd like a call, send me the best number.",
    leave: "You can wait here, or leave a phone number or email so they can reach you.",
    bookHere: (url) => `You can also pick a time here: ${url}`,
    gotContact: (name, sent) => `Thanks${name ? `, ${name}` : ""}. ${sent ? "The team has your details now." : "I've saved your details for the team."}`,
    media: { voice: "I can't listen to recordings, but you can type your question and I'll answer right away.", photo: "I can't look at pictures myself.", other: "I can't open files myself.", contact: "Thanks, I've saved that number.", sticker: "Hi! Send me a question any time." },
    card: "I blanked out the private number you sent. Please don't send card, ID or bank numbers here, and delete that message on your side.",
    forgotten: (shop, n) => `Done. I deleted your ${n} saved messages, your contact details and your open questions with ${shop}. What was already sent to the team stays in their own chat. To talk again, open their link.`,
    from: (shop) => `From ${shop}:`,
    followUp: (url) => `Hi! You asked us about our services recently. Are you still interested? ${url ? `You can pick a time here: ${url}` : "Just reply here and we'll take it from there."}`,
    stopped: (shop) => `Okay. You won't get follow-up messages from ${shop}. You can still ask me anything here.`,
  },
  es: {
    unknown: "Todavía no tengo esa información.",
    sent: (it) => `Envié ${it} al equipo y ellos le responderán.`,
    saved: (it) => `Guardé ${it} para que el equipo lo revise.`,
    it: { question: "su pregunta", callback: "su mensaje", complaint: "su mensaje", emergency: "su mensaje", booking: "su solicitud de cita", quote: "su solicitud de presupuesto", media: "su archivo" },
    complaint: "Lamento lo ocurrido.",
    emergency: "Si alguien está en peligro, llame ahora al 911 o al número de emergencias local.",
    phone: "Si quiere que le llamen, envíeme el mejor número.",
    leave: "Puede esperar aquí o dejar un teléfono o correo para que puedan contactarle.",
    bookHere: (url) => `También puede elegir una hora aquí: ${url}`,
    gotContact: (name, sent) => `Gracias${name ? `, ${name}` : ""}. ${sent ? "El equipo ya tiene sus datos." : "Guardé sus datos para el equipo."}`,
    media: { voice: "No puedo escuchar grabaciones, pero puede escribir su pregunta y le respondo enseguida.", photo: "No puedo ver imágenes.", other: "No puedo abrir archivos.", contact: "Gracias, guardé ese número.", sticker: "¡Hola! Envíeme su pregunta cuando quiera." },
    card: "Borré el número privado que envió. Por favor, no envíe aquí números de tarjeta, identificación o banco, y elimine ese mensaje.",
    forgotten: (shop, n) => `Listo. Borré sus ${n} mensajes guardados, sus datos de contacto y sus preguntas abiertas con ${shop}. Lo que ya se envió al equipo queda en su propio chat. Para hablar de nuevo, abra su enlace.`,
    from: (shop) => `De ${shop}:`,
    followUp: (url) => `¡Hola! Hace poco nos preguntó por nuestros servicios. ¿Todavía le interesa? ${url ? `Puede elegir una hora aquí: ${url}` : "Responda aquí y seguimos con usted."}`,
    stopped: (shop) => `De acuerdo. No recibirá más mensajes de seguimiento de ${shop}. Puede seguir preguntándome aquí.`,
  },
  fr: {
    unknown: "Je n'ai pas encore cette information.",
    sent: (it) => `J'ai envoyé ${it} à l'équipe, qui vous répondra.`,
    saved: (it) => `J'ai gardé ${it} pour l'équipe.`,
    it: { question: "votre question", callback: "votre message", complaint: "votre message", emergency: "votre message", booking: "votre demande de rendez-vous", quote: "votre demande de devis", media: "votre fichier" },
    complaint: "Je suis désolé pour ce problème.",
    emergency: "Si quelqu'un est en danger, appelez tout de suite le 911 ou le numéro d'urgence local.",
    phone: "Si vous voulez être appelé, envoyez-moi le meilleur numéro.",
    leave: "Vous pouvez attendre ici, ou laisser un téléphone ou un e-mail pour qu'on vous recontacte.",
    bookHere: (url) => `Vous pouvez aussi choisir un horaire ici : ${url}`,
    gotContact: (name, sent) => `Merci${name ? `, ${name}` : ""}. ${sent ? "L'équipe a maintenant vos coordonnées." : "J'ai gardé vos coordonnées pour l'équipe."}`,
    media: { voice: "Je ne peux pas écouter les enregistrements, mais écrivez votre question et je réponds tout de suite.", photo: "Je ne peux pas voir les images.", other: "Je ne peux pas ouvrir les fichiers.", contact: "Merci, j'ai enregistré ce numéro.", sticker: "Bonjour ! Envoyez-moi votre question quand vous voulez." },
    card: "J'ai masqué le numéro privé que vous avez envoyé. N'envoyez pas ici de numéro de carte, d'identité ou de banque, et supprimez ce message.",
    forgotten: (shop, n) => `C'est fait. J'ai supprimé vos ${n} messages enregistrés, vos coordonnées et vos questions ouvertes avec ${shop}. Ce qui a déjà été envoyé à l'équipe reste dans leur propre discussion. Pour reparler, ouvrez leur lien.`,
    from: (shop) => `De la part de ${shop} :`,
    followUp: (url) => `Bonjour ! Vous nous avez posé une question récemment. Êtes-vous toujours intéressé ? ${url ? `Vous pouvez choisir un horaire ici : ${url}` : "Répondez ici et nous nous occupons de la suite."}`,
    stopped: (shop) => `D'accord. Vous ne recevrez plus de relances de ${shop}. Vous pouvez toujours poser vos questions ici.`,
  },
  pt: {
    unknown: "Ainda não tenho essa informação.",
    sent: (it) => `Enviei ${it} para a equipe e eles vão responder.`,
    saved: (it) => `Guardei ${it} para a equipe ver.`,
    it: { question: "sua pergunta", callback: "sua mensagem", complaint: "sua mensagem", emergency: "sua mensagem", booking: "seu pedido de horário", quote: "seu pedido de orçamento", media: "seu arquivo" },
    complaint: "Sinto muito pelo ocorrido.",
    emergency: "Se alguém estiver em perigo, ligue agora para o 911 ou para o número de emergência local.",
    phone: "Se quiser receber uma ligação, envie o melhor número.",
    leave: "Você pode esperar aqui ou deixar um telefone ou e-mail para que entrem em contato.",
    bookHere: (url) => `Você também pode escolher um horário aqui: ${url}`,
    gotContact: (name, sent) => `Obrigado${name ? `, ${name}` : ""}. ${sent ? "A equipe já tem seus dados." : "Guardei seus dados para a equipe."}`,
    media: { voice: "Não consigo ouvir gravações, mas escreva sua pergunta e respondo na hora.", photo: "Não consigo ver imagens.", other: "Não consigo abrir arquivos.", contact: "Obrigado, guardei esse número.", sticker: "Olá! Envie sua pergunta quando quiser." },
    card: "Apaguei o número privado que você enviou. Não envie aqui números de cartão, documento ou banco, e apague essa mensagem.",
    forgotten: (shop, n) => `Pronto. Apaguei suas ${n} mensagens guardadas, seus contatos e suas perguntas abertas com ${shop}. O que já foi enviado à equipe fica na conversa deles. Para falar de novo, abra o link deles.`,
    from: (shop) => `De ${shop}:`,
    followUp: (url) => `Olá! Você nos perguntou sobre nossos serviços recentemente. Ainda tem interesse? ${url ? `Você pode escolher um horário aqui: ${url}` : "Responda aqui e continuamos com você."}`,
    stopped: (shop) => `Certo. Você não receberá mais mensagens de acompanhamento de ${shop}. Ainda pode me perguntar qualquer coisa aqui.`,
  },
  zh: {
    unknown: "我目前没有这方面的信息。",
    sent: (it) => `我已将您的${it}发送给团队，他们会跟进。`,
    saved: (it) => `我已保存您的${it}，等待团队查看。`,
    it: { question: "问题", callback: "留言", complaint: "留言", emergency: "留言", booking: "预约请求", quote: "报价请求", media: "文件" },
    complaint: "很抱歉发生这种情况。",
    emergency: "如果有人有危险，请立即拨打911或当地急救电话。",
    phone: "如果希望我们致电，请发送您的电话号码。",
    leave: "您可以在这里等待，也可以留下电话或邮箱，方便他们联系您。",
    bookHere: (url) => `您也可以在这里选择时间：${url}`,
    gotContact: (name, sent) => `谢谢${name ? `，${name}` : ""}。${sent ? "团队已收到您的联系方式。" : "我已为团队保存您的联系方式。"}`,
    media: { voice: "我无法收听录音，但您可以打字提问，我会马上回答。", photo: "我无法查看图片。", other: "我无法打开文件。", contact: "谢谢，我已保存该号码。", sticker: "您好！欢迎随时提问。" },
    card: "我已隐去您发送的私人号码。请不要在此发送银行卡、证件或银行账号，并请删除那条消息。",
    forgotten: (shop, n) => `已完成。我已删除您与${shop}的${n}条已保存消息、联系方式和未解决的问题。已发送给团队的内容仍保留在他们自己的聊天中。如需再次联系，请重新打开他们的链接。`,
    from: (shop) => `来自${shop}：`,
    followUp: (url) => `您好！您最近向我们咨询过服务。您还感兴趣吗？${url ? `您可以在这里选择时间：${url}` : "直接在这里回复即可。"}`,
    stopped: (shop) => `好的，您不会再收到${shop}的跟进消息。您仍然可以在这里提问。`,
  },
  vi: {
    unknown: "Tôi chưa có thông tin đó.",
    sent: (it) => `Tôi đã gửi ${it} của bạn cho nhóm và họ sẽ trả lời.`,
    saved: (it) => `Tôi đã lưu ${it} của bạn để nhóm xem.`,
    it: { question: "câu hỏi", callback: "tin nhắn", complaint: "tin nhắn", emergency: "tin nhắn", booking: "yêu cầu đặt lịch", quote: "yêu cầu báo giá", media: "tệp" },
    complaint: "Tôi rất tiếc về việc đó.",
    emergency: "Nếu có người đang gặp nguy hiểm, hãy gọi ngay 911 hoặc số khẩn cấp địa phương.",
    phone: "Nếu bạn muốn được gọi lại, hãy gửi cho tôi số điện thoại.",
    leave: "Bạn có thể đợi ở đây, hoặc để lại số điện thoại hay email để họ liên hệ.",
    bookHere: (url) => `Bạn cũng có thể chọn giờ tại đây: ${url}`,
    gotContact: (name, sent) => `Cảm ơn${name ? ` ${name}` : ""}. ${sent ? "Nhóm đã có thông tin của bạn." : "Tôi đã lưu thông tin của bạn cho nhóm."}`,
    media: { voice: "Tôi không nghe được bản ghi âm, nhưng bạn có thể gõ câu hỏi và tôi sẽ trả lời ngay.", photo: "Tôi không xem được hình ảnh.", other: "Tôi không mở được tệp.", contact: "Cảm ơn, tôi đã lưu số đó.", sticker: "Xin chào! Hãy gửi câu hỏi bất cứ lúc nào." },
    card: "Tôi đã xóa số riêng tư bạn gửi. Vui lòng không gửi số thẻ, giấy tờ hoặc ngân hàng ở đây, và hãy xóa tin nhắn đó.",
    forgotten: (shop, n) => `Xong. Tôi đã xóa ${n} tin nhắn đã lưu, thông tin liên hệ và các câu hỏi đang mở của bạn với ${shop}. Những gì đã gửi cho nhóm vẫn còn trong cuộc trò chuyện của họ. Muốn trò chuyện lại, hãy mở liên kết của họ.`,
    from: (shop) => `Từ ${shop}:`,
    followUp: (url) => `Xin chào! Gần đây bạn có hỏi về dịch vụ của chúng tôi. Bạn còn quan tâm không? ${url ? `Bạn có thể chọn giờ tại đây: ${url}` : "Hãy trả lời tại đây để chúng tôi hỗ trợ tiếp."}`,
    stopped: (shop) => `Vâng. Bạn sẽ không nhận tin nhắn nhắc lại từ ${shop} nữa. Bạn vẫn có thể hỏi tôi tại đây.`,
  },
};
const words = (lang) => W[lang] || W.en;

/**
 * What the customer is told when their message goes to the owner. `sent` only when it arrived.
 * `mayLeave`: they are on a web page and we have no other way to reach them.
 */
export function passedOn(lang, kind, { sent, answered = false, hasPhone = false, mayLeave = false, bookingUrl = "" } = {}) {
  const w = words(lang);
  const lead = kind === "emergency" ? w.emergency : answered ? "" : kind === "complaint" ? w.complaint : kind === "question" ? w.unknown : "";
  const it = w.it[answered && kind === "question" ? "callback" : kind] || w.it.question;
  const ask = mayLeave ? w.leave : !hasPhone && ["callback", "booking", "quote", "complaint", "emergency"].includes(kind) ? w.phone : "";
  const book = kind === "booking" && !answered && bookingUrl ? w.bookHere(bookingUrl) : "";
  return [lead, (sent ? w.sent : w.saved)(it), ask, book].filter(Boolean).join(" ");
}

/** The reply to a photo, recording, file, contact card or sticker. */
export function mediaReply(lang, type, { sent, answered = false, mayLeave = false } = {}) {
  const w = words(lang);
  if (type === "sticker") return w.media.sticker;
  const cant = answered || type === "location" ? "" : type === "contact" ? w.media.contact : w.media[["voice", "audio", "video_note"].includes(type) ? "voice" : type === "photo" ? "photo" : "other"];
  return [(sent ? w.sent : w.saved)(w.it[["contact", "location"].includes(type) ? "callback" : "media"]), cant, mayLeave && w.leave].filter(Boolean).join(" ");
}

export const contactThanks = (lang, name, { sent } = {}) => words(lang).gotContact(name, sent);

export const blankedNotice = (lang) => words(lang).card;
export const forgottenReceipt = (lang, shop, n) => words(lang).forgotten(shop, n);
export const ownerMessage = (lang, shop, text) => `${words(lang).from(shop)}\n\n${text}`;
/** A message to someone who asked and never booked. `words` are the owner's own, sent as they are. */
export const followUpText = (lang, shop, { words: own = null, url = "" } = {}) => ownerMessage(lang, shop, own || words(lang).followUp(url));
export const languageName = (lang) => ({ es: "Spanish", fr: "French", pt: "Portuguese", zh: "Chinese", vi: "Vietnamese" }[lang] || "");
export const followUpsStopped = (lang, shop) => words(lang).stopped(shop);

const FORGET = /^\W*(?:please\s+)?(?:\/forget(?:me)?|forget (?:about )?me|(?:delete|erase|remove) (?:all (?:of )?)?my (?:data|info|information|messages|details|chat|history)|olv[ií]d(?:ame|ate de m[ií])|(?:borra|borre|elimina|elimine) (?:todos )?mis (?:datos|mensajes)|oublie[zr]?[- ]moi|(?:supprime|supprimez|efface|effacez) (?:toutes )?mes (?:données|messages)|(?:apague|apaga|exclua|exclui) (?:todos )?(?:os )?meus (?:dados|mensagens)|删除我的(?:数据|信息|消息)|忘记我|xóa (?:dữ liệu|tin nhắn) của tôi)(?:\s+(?:please|por favor|s['’]il vous pla[iî]t))?\W*$/i;
export const wantsForgetting = (text) => FORGET.test(String(text ?? "").normalize("NFC"));
const STOP = /^\W*(?:(?:please )?stop(?: (?:messaging|texting|contacting|writing)(?: me)?)?|unsubscribe|opt ?out|no more messages|don['’]?t (?:message|text|contact) me(?: again| anymore)?|leave me alone|para(?:r)?|no me escriban m[aá]s|arr[eê]t(?:ez)?|parem?|停止|退订|dừng lại)\W*$/i;
export const wantsNoFollowUp = (text) => STOP.test(String(text ?? "").normalize("NFC"));
