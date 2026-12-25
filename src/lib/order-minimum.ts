export const MINIMUM_ORDER_TOTAL = 1000;
export const MINIMUM_ORDER_MESSAGE = "Минимальная сумма заказа — 1 000 ₽.";

export function orderLineTotal(price: number, quantity: number, isPack = false): number {
  return Math.round(price * quantity * (isPack ? 0.9 : 1) * 100) / 100;
}

export function orderTotal(lineTotals: number[]): number {
  return Math.round(lineTotals.reduce((sum, total) => sum + total, 0) * 100) / 100;
}

export function meetsOrderMinimum(total: number): boolean {
  return Number.isFinite(total) && total >= MINIMUM_ORDER_TOTAL;
}
