import { Fragment, type ReactNode } from 'react';

/** Bold is the only inline mark a paper uses. */
const inline = (text: string): ReactNode => text.split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-zinc-50">{part}</strong> : <Fragment key={i}>{part}</Fragment>));

/** An agreement or welcome as plain headings, lists and paragraphs. Every line is shown. */
export function Paper({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const close = () => {
    if (!list) return;
    const { ordered, items } = list, Tag = ordered ? 'ol' : 'ul';
    blocks.push(<Tag key={blocks.length} className={`ml-5 space-y-1.5 ${ordered ? 'list-decimal' : 'list-disc'}`}>{items.map((t, i) => <li key={i}>{inline(t)}</li>)}</Tag>);
    list = null;
  };
  for (const raw of text.split('\n')) {
    const row = raw.trim(), head = /^(#{1,3})\s+(.*)$/.exec(row), item = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(row);
    if (item) {
      const ordered = /^\d/.test(row);
      if (!list || list.ordered !== ordered) { close(); list = { ordered, items: [] }; }
      list.items.push(item[1]);
      continue;
    }
    close();
    if (head) blocks.push(head[1].length === 1 ? <h3 key={blocks.length} className="font-vault text-2xl text-zinc-50">{inline(head[2])}</h3> : <h4 key={blocks.length} className="pt-3 font-semibold text-zinc-50">{inline(head[2])}</h4>);
    else if (row) blocks.push(<p key={blocks.length}>{inline(row)}</p>);
  }
  close();
  return <div className="space-y-3 break-words text-[15px] leading-relaxed text-zinc-300">{blocks}</div>;
}
