import { defaultMoneyLocale, formatMinuteRate, formatMoney } from '../money';

// Each viewer reads amounts in their own country's convention, in English.
describe('money', () => {
  it('takes the region of the first browser language that names one', () => {
    expect(defaultMoneyLocale(['fr-CA', 'fr', 'en-US'])).toBe('en-CA');
    expect(defaultMoneyLocale(['fr', 'en-US'])).toBe('en-US');
    expect(defaultMoneyLocale(['fr', 'en'])).toBe('en-US');
    expect(defaultMoneyLocale([])).toBe('en-US');
  });

  it('writes the home dollar as "$" and the other with its country', () => {
    expect(formatMoney(4300, 'CAD', 'en-CA')).toBe('$43.00');
    expect(formatMoney(3000, 'USD', 'en-CA')).toBe('US$30.00');
    expect(formatMoney(3000, 'USD', 'en-US')).toBe('$30.00');
    expect(formatMoney(4300, 'CAD', 'en-US')).toBe('CA$43.00');
  });

  it('writes a per-minute rate in dollars, since a cent sign names no currency', () => {
    expect(formatMinuteRate('2.7', 'CAD', 'en-CA')).toBe('$0.027');
    expect(formatMinuteRate('1.9', 'USD', 'en-CA')).toBe('US$0.019');
    expect(formatMinuteRate('1.9', 'USD', 'en-US')).toBe('$0.019');
    expect(formatMinuteRate('2.7', 'CAD', 'en-US')).toBe('CA$0.027');
  });
});
