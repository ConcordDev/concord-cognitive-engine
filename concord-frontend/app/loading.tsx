import { BrandCrystal } from '@/components/BrandCrystal';
import css from '@/components/Opening.module.css';

export default function GlobalLoading() {
  return (
    <div className={`${css.page} bg-lattice-void text-white`} role="status">
      <span className={css.lit}><BrandCrystal id="opening" className={css.gem} /></span>
      <p>Opening Concord</p>
    </div>
  );
}
