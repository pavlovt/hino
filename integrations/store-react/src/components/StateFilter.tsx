import { stateNames } from '../format';
import { shop } from 'store-client/shop.rune';
import { orderStates } from 'store-client/orders.rune';

/** The form above a list of orders, of the account and of the admin. */
export function StateFilter({ chosen }: { chosen: readonly string[] }) {
  const { router } = shop;
  return (
    <form className="filters" method="get">
      {/* New boxes for a new address, so that they show what it says. */}
      <fieldset key={router.url.search}>
        <legend>State of the order</legend>
        {orderStates.map((status) => (
          <label key={status} className="check">
            <input type="checkbox" name="status" value={status} defaultChecked={chosen.includes(status)} />{' '}
            {stateNames[status]}
          </label>
        ))}
      </fieldset>
      <button>Filter</button>
    </form>
  );
}
