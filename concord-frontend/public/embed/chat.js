// The chat box on a shop's website. One line puts it there:
//   <script async src="https://.../embed/chat.js" data-shop="shop-name"></script>
// Optional: data-color="#1f5fd0", data-theme="dark", data-side="left", data-lang="es",
// data-raise="84" to sit above a bar at the bottom of a phone, and data-page, which fills the
// page instead of floating in the corner. A link on the site with data-chat-open opens it too.
// It lives in its own shadow root, so the site's styles and this box never touch. It asks for
// nothing until somebody talks, apart from one look-up of the shop's name and greeting.
(() => {
  'use strict';
  const me = document.currentScript;
  const shop = me?.dataset.shop || '';
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(shop)) { console.warn('Chat: data-shop is missing or wrong.'); return; }
  if (document.getElementById('concord-chat')) return;
  const api = `${new URL(me.src).origin}/api/channels/web/${shop}/`;
  const whole = 'page' in me.dataset;

  // ── Words ──────────────────────────────────────────────────────────────
  const WORDS = {
    en: { wrong: "This chat isn't available. Check the link, or contact the business directly.", ask: 'Ask a question', type: 'Type your question', send: 'Send', photo: 'Add a photo', close: 'Close chat', book: 'Book a time', bot: 'Automated assistant', open: 'Open now', shut: 'Closed now', team: 'team', keep: (d) => `The shop can read this chat. Kept ${d} days.`, del: 'Delete chat', sure: 'Delete this chat? Anything already sent to the shop stays with them.', yes: 'Delete', no: 'Keep', gone: 'Your chat was deleted.', retry: 'Not sent. Tap to try again.', busy: 'That was a lot of messages. Wait a minute, then try again.', badPhoto: "That picture couldn't be read. Try another one.", drop: 'Remove photo', name: 'Your name', reach: 'Phone or email', leave: 'Send details', badReach: 'Enter a phone number or an email.', sentPhoto: 'Photo', down: "The chat can't be reached right now. Try again in a moment.", fresh: 'New messages' },
    es: { wrong: 'Este chat no está disponible. Revise el enlace o contacte directamente con el negocio.', ask: 'Haga una pregunta', type: 'Escriba su pregunta', send: 'Enviar', photo: 'Añadir una foto', close: 'Cerrar chat', book: 'Reservar', bot: 'Asistente automático', open: 'Abierto ahora', shut: 'Cerrado ahora', team: 'equipo', keep: (d) => `El negocio puede leer este chat. Se guarda ${d} días.`, del: 'Borrar chat', sure: '¿Borrar este chat? Lo que ya se envió al negocio queda con ellos.', yes: 'Borrar', no: 'Conservar', gone: 'Su chat se borró.', retry: 'No se envió. Toque para reintentar.', busy: 'Son muchos mensajes. Espere un minuto e intente de nuevo.', badPhoto: 'No se pudo leer esa imagen. Pruebe con otra.', drop: 'Quitar foto', name: 'Su nombre', reach: 'Teléfono o correo', leave: 'Enviar datos', badReach: 'Escriba un teléfono o un correo.', sentPhoto: 'Foto', down: 'El chat no está disponible ahora. Intente en un momento.', fresh: 'Mensajes nuevos' },
    fr: { wrong: "Ce chat n'est pas disponible. Vérifiez le lien ou contactez directement le commerce.", ask: 'Poser une question', type: 'Écrivez votre question', send: 'Envoyer', photo: 'Ajouter une photo', close: 'Fermer', book: 'Réserver', bot: 'Assistant automatique', open: 'Ouvert', shut: 'Fermé', team: 'équipe', keep: (d) => `Le commerce peut lire ce chat. Il est gardé ${d} jours.`, del: 'Supprimer le chat', sure: 'Supprimer ce chat ? Ce qui a déjà été envoyé au commerce y reste.', yes: 'Supprimer', no: 'Garder', gone: 'Votre chat a été supprimé.', retry: 'Non envoyé. Touchez pour réessayer.', busy: 'Beaucoup de messages. Attendez une minute et réessayez.', badPhoto: "Cette image n'a pas pu être lue. Essayez-en une autre.", drop: 'Retirer la photo', name: 'Votre nom', reach: 'Téléphone ou e-mail', leave: 'Envoyer', badReach: 'Indiquez un téléphone ou un e-mail.', sentPhoto: 'Photo', down: "Le chat n'est pas disponible. Réessayez dans un instant.", fresh: 'Nouveaux messages' },
    pt: { wrong: 'Este chat não está disponível. Confira o link ou fale direto com a loja.', ask: 'Faça uma pergunta', type: 'Digite sua pergunta', send: 'Enviar', photo: 'Adicionar foto', close: 'Fechar chat', book: 'Agendar', bot: 'Assistente automático', open: 'Aberto agora', shut: 'Fechado agora', team: 'equipe', keep: (d) => `A loja pode ler este chat. Ele fica guardado por ${d} dias.`, del: 'Apagar chat', sure: 'Apagar este chat? O que já foi enviado à loja fica com ela.', yes: 'Apagar', no: 'Manter', gone: 'Seu chat foi apagado.', retry: 'Não enviado. Toque para tentar de novo.', busy: 'Muitas mensagens. Espere um minuto e tente de novo.', badPhoto: 'Não foi possível ler a imagem. Tente outra.', drop: 'Remover foto', name: 'Seu nome', reach: 'Telefone ou e-mail', leave: 'Enviar dados', badReach: 'Digite um telefone ou e-mail.', sentPhoto: 'Foto', down: 'O chat não está disponível agora. Tente em instantes.', fresh: 'Novas mensagens' },
    zh: { wrong: '此聊天不可用。请检查链接，或直接联系商家。', ask: '提问', type: '输入您的问题', send: '发送', photo: '添加照片', close: '关闭聊天', book: '预约', bot: '自动助手', open: '营业中', shut: '已打烊', team: '团队', keep: (d) => `商家可以查看此聊天，保留${d}天。`, del: '删除聊天', sure: '删除此聊天？已发送给商家的内容仍由商家保留。', yes: '删除', no: '保留', gone: '您的聊天已删除。', retry: '未发送。点按重试。', busy: '消息太多，请等一分钟再试。', badPhoto: '无法读取该图片，请换一张。', drop: '移除照片', name: '您的姓名', reach: '电话或邮箱', leave: '发送联系方式', badReach: '请输入电话或邮箱。', sentPhoto: '照片', down: '聊天暂时无法使用，请稍后再试。', fresh: '新消息' },
    vi: { wrong: 'Cuộc trò chuyện này không khả dụng. Hãy kiểm tra liên kết hoặc liên hệ trực tiếp với cửa hàng.', ask: 'Đặt câu hỏi', type: 'Nhập câu hỏi của bạn', send: 'Gửi', photo: 'Thêm ảnh', close: 'Đóng', book: 'Đặt lịch', bot: 'Trợ lý tự động', open: 'Đang mở cửa', shut: 'Đã đóng cửa', team: 'nhóm', keep: (d) => `Cửa hàng có thể đọc cuộc trò chuyện này. Lưu trong ${d} ngày.`, del: 'Xóa trò chuyện', sure: 'Xóa cuộc trò chuyện này? Những gì đã gửi cho cửa hàng vẫn ở chỗ họ.', yes: 'Xóa', no: 'Giữ lại', gone: 'Đã xóa cuộc trò chuyện.', retry: 'Chưa gửi được. Chạm để thử lại.', busy: 'Quá nhiều tin nhắn. Hãy đợi một phút rồi thử lại.', badPhoto: 'Không đọc được ảnh. Hãy thử ảnh khác.', drop: 'Bỏ ảnh', name: 'Tên của bạn', reach: 'Điện thoại hoặc email', leave: 'Gửi thông tin', badReach: 'Hãy nhập số điện thoại hoặc email.', sentPhoto: 'Ảnh', down: 'Hiện không thể kết nối. Hãy thử lại sau giây lát.', fresh: 'Tin nhắn mới' },
  };
  const lang = [me.dataset.lang, ...(navigator.languages || [navigator.language])].map((l) => String(l || '').slice(0, 2).toLowerCase()).find((l) => WORDS[l]) || 'en';
  const T = WORDS[lang];

  // ── What this browser keeps: the visitor's secret, and how far they have read ──
  const KEY = `concord-chat-${shop}`;
  const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const newId = () => secret().slice(0, 20);
  let mine = {};
  try { mine = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage is off: this page only */ }
  if (!/^[A-Za-z0-9_-]{43}$/.test(mine.visitor || '')) mine = { visitor: secret(), seen: 0, talked: false };
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch { /* this page only */ } };

  async function call(action, extra = {}) {
    const r = await fetch(api + action, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', body: JSON.stringify({ visitor: mine.visitor, after: last, ...extra }), signal: AbortSignal.timeout?.(90000) });
    return { status: r.status, ...(await r.json()) };
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  const CSS = `
:host{all:initial;--a:#14213d;--on:#fff;--bg:#fff;--ink:#1b1f27;--soft:#5b6472;--line:#dfe3e8;--them:#f1f3f6;--field:#fff;--bad:#a61b1b;
 position:fixed;z-index:2147483000;bottom:16px;right:16px;font:400 16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);-webkit-text-size-adjust:100%}
:host([data-side=left]){right:auto;left:16px}
:host([data-theme=dark]){--bg:#171a20;--ink:#eceff4;--soft:#a3acba;--line:#323844;--them:#252a33;--field:#1f242c;--bad:#ff9d9d}
:host([data-whole]){position:fixed;inset:0;right:0}
*,*::before{box-sizing:border-box;font:inherit;color:inherit;margin:0}
[hidden]{display:none!important}
button{border:0;background:none;padding:0;cursor:pointer;touch-action:manipulation}
button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid color-mix(in srgb,var(--a) 55%,#7aa7ff);outline-offset:2px}
svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none;display:block}
.start{display:flex;align-items:center;gap:10px;min-height:52px;padding:0 20px 0 16px;border-radius:26px;background:var(--a);color:var(--on);font-weight:600;box-shadow:0 2px 6px rgb(0 0 0/.18),0 10px 28px rgb(0 0 0/.16);position:relative}
.dot{position:absolute;top:-6px;right:-4px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:#c62828;color:#fff;font-size:13px;line-height:22px;text-align:center}
.box{display:flex;flex-direction:column;width:380px;height:min(620px,calc(100vh - 32px));background:var(--bg);border:1px solid var(--line);border-radius:16px;overflow:hidden;box-shadow:0 4px 12px rgb(0 0 0/.12),0 24px 60px rgb(0 0 0/.22)}
:host([data-whole]) .box{width:100%;height:100%;border:0;border-radius:0;box-shadow:none}
:host([data-whole]) :is(.top,.log,.foot)>*{width:100%;max-width:680px;margin-inline:auto}
.top{padding:12px 8px 12px 16px;border-bottom:1px solid var(--line)}
.row{display:flex;align-items:center;gap:4px}
.who{flex:1;min-width:0}
.shop{font-weight:650;font-size:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.what{font-size:12.5px;color:var(--soft)}
.icon{display:grid;place-items:center;width:44px;height:44px;border-radius:10px;color:var(--soft)}
.icon:hover{background:var(--them);color:var(--ink)}
.book{font-size:14px;font-weight:600;min-height:36px;padding:0 12px;border-radius:18px;border:1.5px solid var(--a);display:inline-flex;align-items:center;text-decoration:none;white-space:nowrap}
:host([data-theme=dark]) .book{border-color:var(--soft)}
.log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:16px}
.talk{display:flex;flex-direction:column;gap:8px;min-height:100%;justify-content:flex-end;list-style:none;padding:0}
.m{max-width:85%;padding:9px 13px;border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere}
.m a{text-decoration:underline}
.assistant,.team{align-self:flex-start;background:var(--them);border-bottom-left-radius:5px}
.team{background:none;border:1.5px solid var(--a)}
:host([data-theme=dark]) .team{border-color:var(--soft)}
.team b{display:block;font-size:13px;font-weight:650;margin-bottom:2px}
.you{align-self:flex-end;background:var(--a);color:var(--on);border-bottom-right-radius:5px}
.you canvas{display:block;max-width:180px;max-height:180px;border-radius:9px;margin:2px 0 4px}
.wait{opacity:.65}
.failed{align-self:flex-end;font-size:14px;color:var(--bad);min-height:32px;text-decoration:underline}
.note{align-self:center;text-align:center;font-size:14px;color:var(--soft);max-width:90%}
.dots{display:flex;gap:5px;padding:14px}
.dots i{width:7px;height:7px;border-radius:50%;background:var(--soft);animation:b 1.2s infinite}
.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
@keyframes b{0%,60%,100%{opacity:.3}30%{opacity:1}}
.card{align-self:stretch;border:1px solid var(--line);border-radius:12px;padding:12px;display:grid;gap:8px}
.card input{width:100%;min-height:44px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:var(--field)}
.solid{min-height:44px;padding:0 16px;border-radius:9px;background:var(--a);color:var(--on);font-weight:600}
.plain{min-height:44px;padding:0 16px;border-radius:9px;border:1px solid var(--line)}
.two{display:flex;gap:8px;flex-wrap:wrap}
.err{font-size:14px;color:var(--bad)}
.foot{border-top:1px solid var(--line);padding:10px 12px calc(8px + env(safe-area-inset-bottom))}
.write{display:flex;align-items:flex-end;gap:4px;border:1px solid var(--line);border-radius:14px;background:var(--field);padding:3px}
.write:focus-within{border-color:var(--soft)}
textarea{flex:1;min-width:0;border:0;background:none;resize:none;outline:0!important;padding:10px 4px;max-height:132px;font-size:16px;line-height:1.4}
::placeholder{color:var(--soft);opacity:1}
.go{display:grid;place-items:center;width:44px;height:44px;border-radius:11px;background:var(--a);color:var(--on)}
.go[disabled]{opacity:.4;cursor:default}
.pics{display:flex;gap:8px;flex-wrap:wrap;padding-bottom:8px}
.pic{position:relative}.pic canvas{width:60px;height:60px;object-fit:cover;border-radius:9px;display:block;background:var(--them)}
.pic button{position:absolute;top:-8px;right:-8px;width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--bg);display:grid;place-items:center}
.pic svg{width:14px;height:14px}
.fine{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:12.5px;color:var(--soft);padding:6px 4px 0}
.fine button{text-decoration:underline;min-height:28px;white-space:nowrap}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(max-width:760px){:host(:not([data-open],[data-whole])){bottom:calc(16px + var(--raise,0px))}}
@media(max-width:480px){:host([data-open]){inset:0;bottom:auto;height:var(--h,100dvh);top:var(--top,0)}:host([data-open]) .box{width:100%;height:100%;border:0;border-radius:0}}
@media(prefers-reduced-motion:reduce){.dots i{animation:none;opacity:.6}}`;
  const ICONS = { chat: 'M4 5h16v11H9l-5 4z', close: 'M6 6l12 12M18 6L6 18', send: 'M12 19V5M6 11l6-6 6 6', photo: 'M4 7h3l2-2h6l2 2h3v12H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z' };
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && k !== 'list') n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
    return n;
  };
  const icon = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name]); s.append(p);
    return s;
  };
  /** Text with its web addresses made into links. Never read as HTML. */
  const linked = (text) => String(text).split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g).map((part, i) => (i % 2 ? el('a', { href: part, target: '_blank', rel: 'noopener noreferrer nofollow' }, part) : part));

  const host = el('div', { id: 'concord-chat' });
  const color = /^#[0-9a-f]{6}$/i.test(me.dataset.color || '') ? me.dataset.color : null;
  if (color) {
    // Dark words on a light color, white on a dark one, whichever reads better.
    const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(color.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    host.style.setProperty('--a', color);
    host.style.setProperty('--on', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff');
  }
  if (me.dataset.theme === 'dark' || (whole && matchMedia('(prefers-color-scheme: dark)').matches)) host.dataset.theme = 'dark';
  if (host.dataset.theme === 'dark' && !color) { host.style.setProperty('--a', '#dfe6f2'); host.style.setProperty('--on', '#11151c'); }
  if (me.dataset.side === 'left') host.dataset.side = 'left';
  if (/^\d{1,3}$/.test(me.dataset.raise || '')) host.style.setProperty('--raise', `${me.dataset.raise}px`);
  host.lang = lang;
  if (whole) { host.dataset.whole = ''; document.documentElement.lang = lang; }
  const root = host.attachShadow({ mode: 'open' });
  try { const s = new CSSStyleSheet(); s.replaceSync(CSS); root.adoptedStyleSheets = [s]; } catch { root.append(el('style', { textContent: CSS })); }

  const talk = el('ol', { className: 'talk' });
  const log = el('div', { className: 'log', role: 'log', 'aria-live': 'polite', tabIndex: 0 }, talk);
  const name = el('div', { className: 'shop' }), what = el('div', { className: 'what' });
  const book = el('a', { className: 'book', target: '_blank', rel: 'noopener', hidden: true }, T.book);
  const words = el('textarea', { rows: 1, maxLength: 1000, placeholder: T.type, 'aria-label': T.type });
  const go = el('button', { type: 'submit', className: 'go', 'aria-label': T.send, disabled: true }, icon('send'));
  const picker = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const pics = el('div', { className: 'pics', hidden: true });
  const fine = el('div', { className: 'fine' });
  const form = el('form', { className: 'write', onsubmit: (e) => { e.preventDefault(); void submit(); } },
    el('button', { type: 'button', className: 'icon', 'aria-label': T.photo, title: T.photo, onclick: () => picker.click() }, icon('photo')), words, go);
  const box = el('section', { className: 'box', role: whole ? 'region' : 'dialog', hidden: !whole },
    el('header', { className: 'top' }, el('div', { className: 'row' }, el('div', { className: 'who' }, name, what), book,
      whole ? null : el('button', { type: 'button', className: 'icon', 'aria-label': T.close, onclick: () => show(false) }, icon('close')))),
    log, el('footer', { className: 'foot' }, pics, form, picker, fine));
  const dot = el('span', { className: 'dot', hidden: true });
  const start = el('button', { type: 'button', className: 'start', hidden: whole, 'aria-haspopup': 'dialog', onclick: () => show(true) }, icon('chat'), T.ask, dot);
  root.append(start, box);

  // ── Talking ────────────────────────────────────────────────────────────
  let about = null, last = 0, lastTalk = 0, timer = 0, sending = 0, isOpen = whole, ready = false, unread = 0, chosen = [];
  const near = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  const down = () => { log.scrollTop = log.scrollHeight; };
  const put = (node, { always = false } = {}) => { const stay = always || near(); talk.append(node); if (stay) down(); return node; };
  const note = (text) => put(el('li', { className: 'note' }, text));
  const clear = (cls) => root.querySelectorAll(`.${cls}`).forEach((n) => n.remove());

  function bubble(m) {
    return el('li', { className: `m ${m.from}` }, m.from === 'team' ? el('b', {}, `${about.shop} · ${T.team}`) : null, ...(m.from === 'you' && /^\(sent a photo\)/.test(m.text) ? [`[${T.sentPhoto}]${m.text.slice(14)}`] : linked(m.text)));
  }
  function take(messages, { own } = {}) {
    for (const m of messages || []) {
      if (m.id <= last) continue;
      last = m.id;
      if (m === own) continue; // already on the page
      put(bubble(m));
      if (m.from !== 'you' && !isOpen && m.id > (mine.seen || 0)) unread += 1;
    }
    if (isOpen && last > (mine.seen || 0)) { mine.seen = last; keep(); }
    dot.hidden = !unread; dot.textContent = unread > 9 ? '9+' : String(unread);
    start.setAttribute('aria-label', unread ? `${T.ask}. ${T.fresh}: ${unread}` : T.ask);
  }

  async function load() {
    const r = await call('hello', { after: 0 });
    if (!r.ok) throw new Error(r.error);
    about = r; ready = true;
    name.textContent = r.shop;
    box.setAttribute('aria-label', r.shop);
    what.textContent = [T.bot, r.open === true ? T.open : r.open === false ? T.shut : ''].filter(Boolean).join(' · ');
    if (r.booking_url) { book.href = r.booking_url; book.hidden = false; }
    fine.replaceChildren(el('span', {}, T.keep(r.keep_days)), el('button', { type: 'button', onclick: askDelete }, T.del));
    talk.replaceChildren(el('li', { className: 'm assistant' }, ...linked(r.greeting)));
    last = 0;
    take(r.messages);
    if (whole) document.title = r.shop;
    down();
  }

  /** Look for answers: often while talking, seldom while waiting, never when nobody is looking. */
  function plan() {
    clearTimeout(timer);
    if (!mine.talked || document.hidden || sending) return;
    const idle = Date.now() - lastTalk;
    const wait = isOpen ? (idle < 120000 ? 4000 : 12000) : 30000;
    timer = setTimeout(async () => {
      try { const r = await call('poll'); if (r.ok && !sending) take(r.messages); } catch { /* next time */ }
      plan();
    }, wait);
  }

  async function submit() {
    const text = words.value.trim();
    if ((!text && !chosen.length) || !ready) return;
    const photos = chosen; chosen = []; drawPics();
    words.value = ''; grow();
    clear('contact');
    const batch = newId();
    const parts = photos.length ? photos.map((photo, i) => ({ photo, text: i ? '' : text })) : [{ text }];
    // Drawn together, then sent one after another so they arrive in order.
    const queue = parts.map((p) => {
      const item = { id: newId(), batch, ...p };
      item.node = put(el('li', { className: 'm you wait' }, p.photo, p.text), { always: true });
      return item;
    });
    for (const item of queue) await deliver(item);
  }

  // One at a time, in the order they were written, however fast somebody types.
  let line = Promise.resolve();
  const deliver = (item) => (line = line.then(() => send(item)));
  async function send(item) {
    sending += 1; clearTimeout(timer);
    lastTalk = Date.now(); mine.talked = true; keep();
    item.again?.remove();
    clear('dots');
    const dots = put(el('li', { className: 'm assistant dots' }, el('i'), el('i'), el('i'), el('span', { className: 'sr' }, '…')));
    try {
      const r = await call('say', { id: item.id, batch: item.batch, text: item.text, ...(item.photo ? { photo: item.photo.toDataURL('image/jpeg', 0.82) } : {}) });
      dots.remove();
      if (r.forgotten) { forgetHere(r.notice); return; }
      if (!r.ok) throw Object.assign(new Error(r.error), { known: r.error });
      // The saved copy takes this one's place. A picture stays, since only its words are kept.
      const own = r.messages.findLast((m) => m.from === 'you');
      if (own && !item.photo) item.node.replaceChildren(...linked(own.text));
      item.node.classList.remove('wait');
      take(r.messages, { own });
      if (r.notice) note(r.notice);
      if (r.ask_contact) askContact();
    } catch (err) {
      dots.remove();
      if (err.known === 'photo_not_readable' || err.known === 'photo_too_large') { item.node.remove(); note(T.badPhoto); return; }
      if (err.known === 'too_many') note(T.busy);
      item.again = put(el('li', { className: 'again' }, el('button', { type: 'button', className: 'failed', onclick: () => void deliver(item) }, T.retry)));
    } finally { sending -= 1; plan(); }
  }

  /** A small form under a question that went to the shop, so they can be reached after they leave. */
  function askContact() {
    clear('contact');
    const who = el('input', { autocomplete: 'name', placeholder: T.name, 'aria-label': T.name, maxLength: 80 });
    const reach = el('input', { autocomplete: 'email', inputMode: 'email', placeholder: T.reach, 'aria-label': T.reach, maxLength: 200, required: true });
    const err = el('p', { className: 'err', role: 'alert', hidden: true }, T.badReach);
    const card = el('li', { className: 'contact' }, el('form', {
      className: 'card',
      onsubmit: async (e) => {
        e.preventDefault(); err.hidden = true;
        try {
          const r = await call('contact', { name: who.value, reach: reach.value });
          if (!r.ok) { err.textContent = r.error === 'too_many' ? T.busy : T.badReach; err.hidden = false; return; }
          card.remove(); take(r.messages);
        } catch { err.textContent = T.down; err.hidden = false; }
      },
    }, who, reach, err, el('button', { type: 'submit', className: 'solid' }, T.leave)));
    put(card);
  }

  function askDelete() {
    clear('delete');
    const card = el('li', { className: 'delete' }, el('div', { className: 'card' }, el('p', {}, T.sure), el('div', { className: 'two' },
      el('button', { type: 'button', className: 'solid', onclick: async () => { try { const r = await call('forget'); if (r.ok) forgetHere(T.gone); else note(T.busy); } catch { note(T.down); } } }, T.yes),
      el('button', { type: 'button', className: 'plain', onclick: () => card.remove() }, T.no))));
    put(card, { always: true });
    card.querySelector('button').focus();
  }
  function forgetHere(text) {
    clearTimeout(timer);
    mine = { visitor: secret(), seen: 0, talked: false }; keep();
    last = 0; unread = 0;
    talk.replaceChildren(el('li', { className: 'm assistant' }, ...linked(about.greeting)));
    note(text);
  }

  // ── Photos: shrunk here, which also drops the place and time a phone hides in them ──
  // Kept as a canvas, not an address, so a site's own rules about images can't hide it.
  async function shrink(file) {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = el('canvas', { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)), role: 'img', 'aria-label': T.sentPhoto });
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    return c;
  }
  function drawPics() {
    const stay = near();
    pics.hidden = !chosen.length;
    pics.replaceChildren(...chosen.map((photo, i) => el('div', { className: 'pic' }, photo, el('button', { type: 'button', 'aria-label': T.drop, onclick: () => { chosen.splice(i, 1); drawPics(); } }, icon('close')))));
    if (stay) down();
    go.disabled = !words.value.trim() && !chosen.length;
  }
  picker.addEventListener('change', async () => {
    for (const file of [...picker.files].slice(0, 5 - chosen.length)) {
      try { chosen.push(await shrink(file)); } catch { note(T.badPhoto); }
    }
    picker.value = ''; drawPics(); words.focus();
  });

  // ── The box ────────────────────────────────────────────────────────────
  const grow = () => { words.style.height = 'auto'; words.style.height = `${Math.min(132, words.scrollHeight)}px`; go.disabled = !words.value.trim() && !chosen.length; };
  const touch = matchMedia('(pointer: coarse)').matches;
  words.addEventListener('input', grow);
  words.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); void submit(); } });
  // The site behind must not act on what is typed here.
  for (const k of ['keydown', 'keyup', 'keypress']) host.addEventListener(k, (e) => e.stopPropagation());
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !whole) show(false); });

  async function show(on) {
    isOpen = on;
    box.hidden = !on; start.hidden = on;
    host.toggleAttribute('data-open', on);
    if (!on) { start.focus(); plan(); return; }
    unread = 0;
    if (!ready) {
      try { await load(); } catch { talk.replaceChildren(el('li', { className: 'note' }, T.down)); return; }
    }
    take([]); down(); plan();
    if (!touch) words.focus(); else log.focus();
  }
  // With a phone's keyboard up, the box fits the part of the screen that is left.
  const fit = () => { const v = window.visualViewport; if (v && isOpen && !whole) { host.style.setProperty('--h', `${v.height}px`); host.style.setProperty('--top', `${v.offsetTop}px`); down(); } };
  window.visualViewport?.addEventListener('resize', fit);
  window.visualViewport?.addEventListener('scroll', fit);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { clearTimeout(timer); return; }
    if (ready && mine.talked && !sending) { try { const r = await call('poll'); if (r.ok) take(r.messages); } catch { /* next time */ } }
    plan();
  });

  // A site's own button. Until the chat is ready the link works as a link.
  document.addEventListener('click', (e) => {
    if (!ready || whole || e.defaultPrevented || !e.target.closest?.('[data-chat-open]')) return;
    e.preventDefault(); void show(true);
  });

  const begin = async () => {
    try {
      await load();
      document.body.append(host);
      if (whole) { down(); if (!touch) words.focus(); }
      plan();
    } catch (err) {
      if (!whole) { console.warn(`Chat: not shown. Check the shop name, and that this website is on its list. (${err.message})`); return; }
      talk.replaceChildren(el('li', { className: 'note' }, err.message === 'chat_unavailable' ? T.wrong : T.down)); form.hidden = true;
      document.body.append(host);
    }
  };
  if (document.body) void begin(); else document.addEventListener('DOMContentLoaded', begin);
})();
