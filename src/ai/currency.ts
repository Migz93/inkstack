import type { AiCostCurrency, AiCostDisplay } from '../types/aiImages.js';
import { readResponseText } from './remoteData.js';

const referenceRatesUrl = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
interface ReferenceRates {
  rateDate: string;
  usd: number;
  gbp: number;
}

let lastRates: ReferenceRates | undefined;
let refreshAfter = 0;
let pending: Promise<ReferenceRates | undefined> | undefined;

async function refreshRates() {
  try {
    const response = await fetch(referenceRatesUrl, { redirect: 'error', signal: AbortSignal.timeout(4_000) });
    const xml = await readResponseText(response, 32 * 1024);
    const rateDate = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
    const rates = new Map(Array.from(xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]\s*\/>/g),
      ([, currency, rate]) => [currency, Number(rate)]));
    const usd = rates.get('USD');
    const gbp = rates.get('GBP');
    if (!rateDate || !usd || !gbp || !Number.isFinite(usd) || !Number.isFinite(gbp)) {
      throw new Error('ECB reference rates unavailable');
    }
    lastRates = { rateDate, usd, gbp };
    refreshAfter = Date.now() + 60 * 60_000;
  } catch {
    refreshAfter = Date.now() + 5 * 60_000;
  }
  return lastRates;
}

export async function getAiCostDisplay(currency: AiCostCurrency): Promise<AiCostDisplay> {
  if (currency === 'USD') return { currency, rateFromUsd: 1, rateDate: null };
  if (Date.now() >= refreshAfter) pending ??= refreshRates().finally(() => { pending = undefined; });
  const rates = pending ? await pending : lastRates;
  return {
    currency,
    rateFromUsd: rates ? (currency === 'GBP' ? rates.gbp : 1) / rates.usd : null,
    rateDate: rates?.rateDate ?? null,
  };
}
