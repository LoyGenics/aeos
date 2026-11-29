# ledger-lite

Money helpers for a small shop: carts, printed invoices and a daily revenue report.

- `src/money.mjs`: parse and format amounts.
- `src/cart.mjs`: cart line and cart totals.
- `src/invoice.mjs`: printable invoice lines and totals.
- `src/report.mjs`: daily revenue from the printed invoice totals of the day.

Run the tests with `npm test` (`node --test 'test/*.test.mjs'`). No dependencies.
