import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findDropTarget,
  isUnchanged,
  skipMoving,
  type DropTarget,
  type MeasuredRow,
} from "./dragReorder.ts";

// "a" は一覧の直下の項目、"G1" はグループの見出し、"b:1" はグループ1の中の項目。
// 行は高さ20で隙間なく並ぶ。
function rows(...specs: string[]): MeasuredRow<string>[] {
  return specs.map((spec, i) => {
    const [name, group] = spec.split(":");
    const isGroup = name.startsWith("G");
    return {
      key: name,
      ref: name,
      label: name,
      isGroup,
      groupId: isGroup ? Number(name.slice(1)) : group ? Number(group) : null,
      top: i * 20,
      bottom: i * 20 + 20,
    };
  });
}

// 0:a 1:G1 2:b 3:c 4:d 5:G2 6:e
const LIST = rows("a", "G1", "b:1", "c:1", "d", "G2", "e");
const row = (key: string) => LIST.find((r) => r.key === key)!;
const upper = (i: number) => i * 20 + 5;
const lower = (i: number) => i * 20 + 15;

/** "グループ/前の項目@線の高さ"。 */
function at(dragged: string, y: number): string {
  const t = findDropTarget(LIST, row(dragged), y)!;
  return `${t.groupId ?? "-"}/${t.before ?? "end"}@${t.lineY}`;
}

describe("findDropTarget (item)", () => {
  it("puts the item before or after a top-level row", () => {
    assert.equal(at("e", upper(0)), "-/a@0");
    assert.equal(at("e", lower(0)), "-/G1@20");
  });

  it("enters a group at its start from the lower half of the heading", () => {
    assert.equal(at("e", upper(1)), "-/G1@20");
    assert.equal(at("e", lower(1)), "1/b@40");
  });

  it("enters an empty group", () => {
    const list = rows("a", "G3", "d");
    assert.deepEqual(findDropTarget(list, list[0], lower(1)), {
      groupId: 3,
      before: null,
      lineY: 40,
    });
  });

  it("appends to the group below its last member, and leaves it above the next row", () => {
    assert.equal(at("e", upper(3)), "1/c@60");
    assert.equal(at("e", lower(3)), "1/end@80");
    assert.equal(at("e", upper(4)), "-/d@80");
  });

  it("goes to the end of the list below the last row", () => {
    assert.equal(at("a", 500), "-/end@140");
    assert.equal(at("a", lower(6)), "-/end@140");
  });

  it("uses the first row above the list and the lower row in a gap", () => {
    assert.equal(at("e", -30), "-/a@0");
    const gapped = [
      { ...rows("a")[0] },
      { ...rows("d")[0], top: 30, bottom: 50 },
    ];
    assert.equal(findDropTarget(gapped, gapped[0], 25)!.before, "d");
  });

  it("returns null for an empty list", () => {
    assert.equal(findDropTarget([], row("a"), 0), null);
  });
});

describe("findDropTarget (group)", () => {
  it("only targets boundaries outside groups, by the half of each whole block", () => {
    assert.equal(at("G2", upper(0)), "-/a@0");
    // グループ1(見出しと b, c)は 20〜80。
    assert.equal(at("G2", lower(1)), "-/G1@20");
    assert.equal(at("G2", upper(2)), "-/G1@20");
    assert.equal(at("G2", lower(2)), "-/d@80");
    assert.equal(at("G2", lower(3)), "-/d@80");
  });

  it("goes to the end after the last block", () => {
    assert.equal(at("G1", lower(6)), "-/end@140");
    assert.equal(at("G1", 500), "-/end@140");
  });
});

const target = (dragged: string, y: number) => findDropTarget(LIST, row(dragged), y)!;
const unchanged = (moving: string[], to: DropTarget<string>) => {
  const keys = new Set(moving);
  return isUnchanged(LIST, keys, skipMoving(LIST, to, keys));
};

describe("skipMoving", () => {
  const before = (moving: string[], y: number) =>
    skipMoving(LIST, target("a", y), new Set(moving)).before;

  it("keeps a destination that does not move", () => {
    assert.equal(before(["a"], upper(4)), "d");
  });

  it("uses the next item that stays in the same container", () => {
    assert.equal(before(["a", "d"], upper(4)), "G2");
    assert.equal(before(["b"], lower(1)), "c");
    assert.equal(before(["b", "c"], lower(1)), null);
    assert.equal(before(["e"], upper(6)), null);
  });
});

describe("isUnchanged", () => {
  const same = (dragged: string, y: number) => unchanged([dragged], target(dragged, y));

  it("is true for both halves of the dragged row and the facing halves of its neighbours", () => {
    for (const y of [upper(4), lower(4), upper(5)]) assert.equal(same("d", y), true, `${y}`);
    for (const y of [upper(2), lower(2), upper(3), lower(1)]) {
      assert.equal(same("b", y), true, `${y}`);
    }
    assert.equal(same("c", lower(3)), true);
  });

  it("is false when the group or the neighbour changes", () => {
    assert.equal(same("d", lower(3)), false); // グループ1の末尾へ
    assert.equal(same("c", upper(4)), false); // グループの外へ
    assert.equal(same("a", lower(1)), false);
    assert.equal(same("b", 500), false); // グループ1から一覧の末尾へ
    assert.equal(same("e", 500), true); // もともと末尾
    assert.equal(same("d", lower(5)), false); // 空のグループへ
  });

  it("treats a group as unchanged within its own block", () => {
    const block = ["G1", "b", "c"];
    assert.equal(unchanged(block, target("G1", upper(2))), true);
    assert.equal(unchanged(block, target("G1", lower(2))), true);
    assert.equal(unchanged(block, target("G1", lower(4))), false);
  });

  it("gathers several rows, so it is unchanged only when they are already together", () => {
    assert.equal(unchanged(["b", "c"], target("b", upper(2))), true);
    assert.equal(unchanged(["b", "c"], target("b", lower(3))), true);
    assert.equal(unchanged(["a", "d"], target("a", upper(0))), false);
    assert.equal(unchanged(["a", "d"], target("a", upper(4))), false);
    assert.equal(unchanged(["c", "d"], target("c", upper(3))), false);
  });
});

// 閉じたグループは、中の行を渡さない。0:a 1:G1(閉) 2:G2(閉) 3:e
describe("closed groups", () => {
  const closed = rows("a", "G1", "G2", "e");
  const find = (key: string) => closed.find((r) => r.key === key)!;
  const drop = (key: string, y: number) => findDropTarget(closed, find(key), y)!;
  const unchanged = (key: string, y: number) =>
    isUnchanged(closed, new Set([key]), drop(key, y));

  it("appends to the group from the lower half of the heading", () => {
    assert.deepEqual(drop("e", lower(1)), { groupId: 1, before: null, lineY: 40 });
    assert.deepEqual(drop("a", lower(2)), { groupId: 2, before: null, lineY: 60 });
  });

  it("treats entering the group right above as a change", () => {
    assert.equal(unchanged("e", lower(2)), false);
    assert.equal(unchanged("a", lower(1)), false);
  });

  it("keeps the same position as unchanged", () => {
    const target = skipMoving(closed, drop("e", upper(3)), new Set(["e"]));
    assert.equal(isUnchanged(closed, new Set(["e"]), target), true);
  });
});
