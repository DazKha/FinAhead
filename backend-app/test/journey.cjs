// Start the demo server against a test Mongo database first.
const test = require("node:test");
const assert = require("node:assert/strict");
const base = process.env.DEMO_TEST_URL;
test(
  "isolated session, purchase, confirmed plan and new expense",
  { skip: !base },
  async () => {
    const send = async (path, token, body) =>
      fetch(base + "/copilot-api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const open = async () =>
      (await (await send("session", "", {})).json()).token;
    const a = await open(),
      b = await open();
    const initial = await (await send("dashboard", a)).json();
    assert.ok(initial.recent > initial.previous);
    assert.match(
      (await (await send("ask", a, { message: "Nếu mua áo 250k?" })).json())
        .answer,
      /-470000/,
    );
    assert.equal(
      (await send("confirm", a, { revision: 0, limit: initial.limit })).status,
      400,
    );
    const plan = await (
      await send("confirm", a, {
        revision: 0,
        confirmed: true,
        limit: initial.limit,
      })
    ).json();
    assert.equal(plan.plan.spent, 0);
    const after = await (
      await send("expense", a, { revision: 1, amount: 35000 })
    ).json();
    assert.equal(after.plan.spent, 35000);
    assert.equal(
      (await send("expense", a, { revision: 1, amount: 35000 })).status,
      409,
    );
    assert.equal((await (await send("dashboard", a)).json()).plan.spent, 35000);
    assert.equal((await (await send("dashboard", b)).json()).revision, 0);
    assert.equal((await send("dashboard", "invalid")).status, 401);
    assert.equal((await fetch(base + "/v1/expense/many")).status, 404);
  },
);
