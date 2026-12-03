const test = require("node:test");
const assert = require("node:assert/strict");
const { groupVslimFrames } = require("../dist/src/copilot/router");
const { isFrameEnough } = require("../dist/src/app/utils/utils");

test("VSLIM slot grouping preserves multiple separate expenses from one prediction", () => {
  const grouped = groupVslimFrames({
    intents: ["add_expense"],
    entities: [
      { key: "target_date", text: "Hôm nay", intent: "add_expense" },
      { key: "target_description", text: "ăn trưa", intent: "add_expense" },
      { key: "target_price", text: "45 k", intent: "add_expense" },
      { key: "target_description", text: "uống cà phê", intent: "add_expense" },
      { key: "target_price", text: "35 k", intent: "add_expense" },
      { key: "target_description", text: "đổ xăng", intent: "add_expense" },
      { key: "target_price", text: "20 k", intent: "add_expense" },
    ],
  });
  assert.equal(grouped.doableFrames.length, 3);
  assert.equal(grouped.incompleteFrames.length, 0);
  assert.ok(grouped.doableFrames.every(isFrameEnough));
  assert.deepEqual(grouped.doableFrames.map(x => [x.description, x.price, x.date]), [
    ["ăn trưa", "45 k", "Hôm nay"],
    ["uống cà phê", "35 k", "Hôm nay"],
    ["đổ xăng", "20 k", "Hôm nay"],
  ]);
});

test("VSLIM parser marks incomplete add slots for clarification instead of creating a partial frame", () => {
  const grouped = groupVslimFrames({
    intents: ["add_expense"],
    entities: [{ key: "target_description", text: "uống trà sữa", intent: "add_expense" }],
  });
  assert.equal(grouped.doableFrames.length, 0);
  assert.equal(grouped.incompleteFrames.length, 1);
  assert.equal(isFrameEnough(grouped.incompleteFrames[0]), false);
});

test("VSLIM mixed intents remain separately represented for ambiguity checks", () => {
  const grouped = groupVslimFrames({
    intents: ["add_expense", "update_expense"],
    entities: [
      { key: "target_description", text: "ăn sáng", intent: "add_expense" },
      { key: "target_price", text: "30 k", intent: "add_expense" },
      { key: "condition_description", text: "tiền điện", intent: "update_expense" },
      { key: "target_price", text: "500 k", intent: "update_expense" },
    ],
  });
  assert.deepEqual(new Set(grouped.doableFrames.map(x => x.intent)), new Set(["add_expense", "update_expense"]));
});
