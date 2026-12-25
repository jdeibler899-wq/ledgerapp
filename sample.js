// Made-up data for looking around. It is never saved.
import { actions, emptyData, isoDay, today } from "./core.js";

export function sample() {
  const data = emptyData(), now = new Date();
  actions.category(data, { name: "Gas", color: "#f2a600" });
  data.rules.sheetz = "Gas";
  const month = (n, d) => isoDay(new Date(now.getFullYear(), now.getMonth() + n, d, 12));
  const account = (name, institution, type, balance, apr, payment, due) =>
    actions.account(data, { name, institution, type, balance, apr, payment, due_date: due ? month(1, due) : "" }).id;
  const chk = account("Everyday Checking", "Sample Bank", "checking", 3240.18);
  account("Savings", "Sample Bank", "savings", 6850);
  const card = account("Rewards Card", "Sample Card Co", "credit", 1184.52, 24.99, 40, 12);
  const auto = account("Auto Loan", "Sample Auto Finance", "auto", 17420, 6.4, 412, 5);
  account("Direct Subsidized", "Sample Servicer", "student", 9800, 4.99, 118, 20);
  account("Direct Unsubsidized", "Sample Servicer", "student", 14350, 6.54, 171, 20);
  for (let back = 5; back >= 0; back--) {
    const add = (a, d, name, amount, category) => {
      if (month(-back, d) <= today()) actions.transaction(data, { account_id: a, date: month(-back, d), name, amount, category });
    };
    add(chk, 1, "Paycheck", -2150, "Income");
    add(chk, 15, "Paycheck", -2150, "Income");
    add(chk, 1, "Rent", 1150, "Housing");
    add(chk, 5, "Sample Auto Finance", 412, "Car payment");
    add(chk, 20, "Student loan payment", 289, "Student loans");
    add(chk, 8, "Electric company", 81 + back * 3.1, "Utilities");
    [4, 11, 18, 25].forEach((d, i) => add(card, d, "Grocery store", 62 + i * 13.7 + back, "Groceries"));
    [2, 9, 17, 22].forEach((d, i) => add(card, d, "Coffee shop", 6.4 + i * 5.1, "Dining"));
    [7, 16, 24].forEach(d => add(card, d, "Sheetz", 39 + d / 5, "Gas"));
    add(card, 13, "Warehouse club", 120, "Groceries");
    add(card, 14, "Ride share", 24.5, "Transportation");
  }
  // A couple of shared purchases, to show how they are left out of your spending.
  const mine = data.transactions.filter(t => t.date.startsWith(today().slice(0, 7)) && t.account_id === card);
  if (mine[0]) actions.owner(data, { id: mine[0].id, who: "Alex" });
  if (mine[1]) actions.split(data, { id: mine[1].id, parts: [{ amount: (mine[1].amount_cents / 200).toFixed(2), who: "Alex" }] });
  [["Housing", 1150], ["Groceries", 300], ["Dining", 180]].forEach(([category, amount]) => actions.budget(data, { category, amount }));
  actions.goal(data, { name: "Emergency fund", target: 10000, saved: 6850, target_date: month(10, 1) });
  actions.goal(data, { name: "Summer trip", target: 2000, saved: 450, target_date: month(6, 1) });
  const car = actions.car(data, { name: "My car (sample)", account_id: auto, value: 18750 }).id;
  data.cars.find(c => c.id === car).history.unshift(...[19900, 19650, 19500, 19200, 19000].map((v, i) => ({ date: month(i - 5, 1), value_cents: v * 100 })));
  return data;
}
