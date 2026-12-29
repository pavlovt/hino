import { $state } from '@re-runes/core/runes';
import type { ResultOf } from 'gql.tada';
import { gql } from './client';
import { StockChanged } from 'store-documents/catalogue';

/** The stock of one product while a page shows it, by the subscription. */
export class LiveStock {
  /** The newest event. */
  newest = $state.raw<{ productId: string; variants: NonNullable<ResultOf<typeof StockChanged>['stockChanged']> } | undefined>(undefined);

  /** Follows the stock of a product until the function that it returns is called. For an effect of the page. */
  watch(productId: string) {
    const controller = new AbortController();
    void this.#listen(productId, controller.signal);
    return () => {
      controller.abort();
      // Nothing follows it any more, and it would hide the newer stock of an answer.
      this.newest = undefined;
    };
  }

  async #listen(productId: string, signal: AbortSignal) {
    try {
      for await (const { stockChanged } of gql.listen(StockChanged, { productId }, { signal })) {
        if (stockChanged) this.newest = { productId, variants: stockChanged };
      }
    } catch {
      // The page was left, or the store ended the stream. The stock is then as old as the page, and the cart checks it.
    }
    // Not after an abort: the next page may be following by now.
    if (!signal.aborted) this.newest = undefined;
  }
}
