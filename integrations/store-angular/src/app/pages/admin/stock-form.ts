/** The changes of a form that has a field `by:<variant id>` for each variant, or what is wrong with them. */
export function readStock(form: FormData): { variantId: string; by: number }[] | string {
  const typed = [...form]
    .filter(([name]) => name.startsWith('by:'))
    .map(([name, value]) => ({ variantId: name.slice('by:'.length), by: String(value).trim() }))
    .filter(({ by }) => by !== '');
  if (typed.some(({ by }) => !/^[+-]?\d{1,8}$/.test(by))) {
    return 'Give each change as a whole number, such as 5 or -2';
  }
  const changes = typed.map(({ variantId, by }) => ({ variantId, by: Number(by) })).filter(({ by }) => by !== 0);
  return changes.length > 0 ? changes : 'Give a change for one variant at least';
}
