import { describe, expect, it } from 'vitest';
import { readAmount, readDate, readStatement } from '@/components/accounting/book/statement';

describe('reading a bank statement', () => {
  it('reads quoted CSV with separate debit and credit columns', () => {
    const s = readStatement('Your account\nDate,Description,Debit,Credit,Balance\n2026-12-01,"TIMBER, NORTH",82.40,,900\n2026-12-02,"SAID ""PAID""",,"1,200.00",2100\n');
    expect(s.lines).toEqual([{ date: '2026-12-01', description: 'TIMBER, NORTH', amount: -82.4, bankRef: undefined }, { date: '2026-12-02', description: 'SAID "PAID"', amount: 1200, bankRef: undefined }]);
  });
  it('asks which comes first when dates read both ways, and works it out when they do not', () => {
    const csv = 'Date;Details;Amount\n03/04/2026;Fuel;-10,50';
    expect(readStatement(csv).dayFirstUnclear).toBe(true);
    expect(readStatement(csv, true).lines[0]).toMatchObject({ date: '2026-04-03', amount: -10.5 });
    expect(readStatement(csv, false).lines[0].date).toBe('2026-03-04');
    const sure = readStatement('Date,Details,Amount\n25/04/2026,Fuel,-10');
    expect(sure.dayFirstUnclear).toBe(false);
    expect(sure.lines[0].date).toBe('2026-04-25');
  });
  it('names the rows it left out instead of guessing', () => {
    const s = readStatement('Date,Description,Amount\nsoon,A,5\n2026-02-30,B,5\n2026-02-01,C,\n2026-02-02,D,5');
    expect(s.lines).toHaveLength(1);
    expect(s.skipped).toEqual(['Row 2: no readable date', 'Row 3: no readable date', 'Row 4: no amount']);
  });
  it('reads OFX', () => {
    const s = readStatement('<OFX><STMTTRN>\n<DTPOSTED>20261203120000\n<TRNAMT>-18.00\n<FITID>77\n<NAME>CITY &amp; PARKING\n</STMTTRN><STMTTRN><TRNAMT>5</STMTTRN>');
    expect(s.lines).toEqual([{ date: '2026-12-03', amount: -18, description: 'CITY & PARKING', bankRef: '77' }]);
    expect(s.skipped).toHaveLength(1);
  });
  it('reads the ways banks write amounts and dates', () => {
    expect([readAmount('(12.00)'), readAmount('$1,234.50'), readAmount('1.234,50'), readAmount('9.00-'), readAmount('n/a')]).toEqual([-12, 1234.5, 1234.5, -9, null]);
    expect([readDate('5 Mar 2026', false), readDate('Mar 5, 2026', false), readDate('20260305', false)]).toEqual(['2026-03-05', '2026-03-05', '2026-03-05']);
  });
});
