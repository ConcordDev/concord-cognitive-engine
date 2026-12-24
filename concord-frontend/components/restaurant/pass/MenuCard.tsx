import { Allergens, type Dish } from './kit';
import css from './pass.module.css';

type Item = Pick<Dish, 'id' | 'name' | 'section' | 'price' | 'allergenStatus' | 'allergens'>;
/** The menu as it is handed to a guest. The owner's preview and the public page are this same card. */
export function MenuCard({ name, cuisine, hours, address, dishes, money, average, count }: { name: string; cuisine: string; hours: string; address: string; dishes: Item[]; money: (n: number | null) => string; average: number | null; count: number }) {
  const parts = [...new Set(dishes.map((d) => d.section || 'Menu'))];
  return (
    <article className={css.menuCard} aria-label={`${name} menu`}>
      <h2>{name}</h2>{cuisine && <p>{cuisine}</p>}
      {average != null && <p>{average} of 5 from {count} {count === 1 ? 'guest' : 'guests'}</p>}
      {parts.map((s) => <section key={s}><h3>{s}</h3><ul>{dishes.filter((d) => (d.section || 'Menu') === s).map((d) => <li key={d.id}><p><b>{d.name}</b><span className={css.dots} aria-hidden /><span>{d.price == null ? 'Ask' : money(d.price)}</span></p><Allergens dish={d} /></li>)}</ul></section>)}
      {!dishes.length && <p>The menu is on its way.</p>}
      <footer>{hours && <p>{hours}</p>}{address && <p>{address}</p>}<p>Traces are possible in any dish. Tell us about an allergy before you order.</p></footer>
    </article>
  );
}
