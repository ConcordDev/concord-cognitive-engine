/** The citation styles, as the server names them (server/lib/research/styles.js; a server test keeps the two the same). */
export const CITE_STYLES = [
  { id: 'apa', name: 'APA (7th)' },
  { id: 'mla', name: 'MLA (9th)' },
  { id: 'chicago', name: 'Chicago (notes)' },
  { id: 'chicago-author-date', name: 'Chicago (author-date)' },
  { id: 'vancouver', name: 'Vancouver' },
  { id: 'harvard', name: 'Harvard (Cite Them Right)' },
  { id: 'ieee', name: 'IEEE' },
  { id: 'ama', name: 'AMA (11th)' },
  { id: 'nature', name: 'Nature' },
  { id: 'science', name: 'Science' },
  { id: 'cell', name: 'Cell' },
  { id: 'acs', name: 'ACS (chemistry)' },
  { id: 'aps', name: 'APS (physics)' },
  { id: 'acm', name: 'ACM' },
  { id: 'asa', name: 'ASA (sociology)' },
  { id: 'apsa', name: 'APSA (politics)' },
  { id: 'elsevier', name: 'Elsevier (Harvard)' },
  { id: 'springer', name: 'Springer (author-date)' },
  { id: 'mhra', name: 'MHRA' },
  { id: 'oscola', name: 'OSCOLA (law)' },
  { id: 'abnt', name: 'ABNT (Brazil)' },
  { id: 'bibtex', name: 'BibTeX' },
  { id: 'ris', name: 'RIS' },
] as const;

const REMEMBER = 'concord:research:cite-style';
export const savedStyle = () => { try { const v = window.localStorage.getItem(REMEMBER); return CITE_STYLES.some((s) => s.id === v) ? String(v) : 'apa'; } catch { return 'apa'; } };
export const rememberStyle = (id: string) => { try { window.localStorage.setItem(REMEMBER, id); } catch { /* private window */ } };
