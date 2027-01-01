// The printable resume escapes what people typed and lays out each section.
import { describe, it, expect } from 'vitest';
import { resumeHtml } from '@/components/experience/CareerPortfolio';

describe('printable resume', () => {
  it('lays out name, experience, education and skills, escaping typed text', () => {
    const html = resumeHtml({
      summary: { name: 'Ada <Lovelace>', title: 'Analyst' },
      skills: [{ name: 'Maths' }, { name: 'Writing' }],
      experience: [{ role: 'Engineer', company: 'Babbage & Co', startDate: '1842', endDate: '1843' }],
      education: [{ degree: 'BSc', field: 'Mathematics', institution: 'Home study', year: 1835 }],
    });
    expect(html).toContain('<h1>Ada &lt;Lovelace&gt;</h1>');
    expect(html).toContain('<b>Engineer</b>, Babbage &amp; Co <span>1842 to 1843</span>');
    expect(html).toContain('<b>BSc in Mathematics</b>, Home study <span>1835</span>');
    expect(html).toContain('<p>Maths, Writing</p>');
  });
  it('leaves out empty sections', () => {
    const html = resumeHtml({ summary: { name: 'X' }, skills: [], experience: [], education: [] });
    expect(html).not.toContain('<h2>');
  });
});
