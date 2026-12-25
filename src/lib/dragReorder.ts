// ドラッグでの並べ替えの、ドロップ位置の判定。画面にも状態にも依存しない。
// 一覧は「グループなしの項目」と「見出しと中の項目」が縦に1列に並んだもの。

/** 一覧の1行。上から表示順に並べて渡す。 */
export interface DragRow<R> {
  /** 行を見分けるキー。 */
  key: string;
  /** 移動の対象・移動先の指定に使う値。 */
  ref: R;
  isGroup: boolean;
  /** ドラッグ中にカーソルの上に出す名前。 */
  label: string;
  /** 中の項目は入っているグループ、グループの見出しは自身の id、他は null。 */
  groupId: number | null;
}

export type MeasuredRow<R> = DragRow<R> & { top: number; bottom: number };

export interface DropTarget<R> {
  /** 入れるグループ。null はグループなし。 */
  groupId: number | null;
  /** この項目の前に入れる。null は(グループの中か一覧の)末尾。 */
  before: R | null;
  /** 挿入位置の線を引く高さ。 */
  lineY: number;
}

/** グループの外にある行(グループなしの項目か、グループの見出し)。 */
function isTopLevel<R>(row: DragRow<R>): boolean {
  return row.isGroup || row.groupId === null;
}

/**
 * ポインターの高さ `y` から移動先を決める。行の上半分はその行の前、下半分は後ろ。
 * グループ見出しの下半分はグループの先頭。最後の行より下は一覧の末尾。
 * グループを動かすときは、グループの外の区切りだけが対象になる。
 */
export function findDropTarget<R>(
  rows: readonly MeasuredRow<R>[],
  dragged: DragRow<R>,
  y: number,
): DropTarget<R> | null {
  if (rows.length === 0) return null;
  const end: DropTarget<R> = { groupId: null, before: null, lineY: rows[rows.length - 1].bottom };

  if (dragged.isGroup) {
    // 見出しと中の項目をまとめた1かたまりごとに、上半分は前、下半分は後ろ。
    const starts = rows.flatMap((row, i) => (isTopLevel(row) ? [i] : []));
    for (let n = 0; n < starts.length; n++) {
      const first = rows[starts[n]];
      const next = n + 1 < starts.length ? rows[starts[n + 1]] : undefined;
      const last = rows[(n + 1 < starts.length ? starts[n + 1] : rows.length) - 1];
      if (y >= last.bottom) continue;
      if (y < (first.top + last.bottom) / 2) {
        return { groupId: null, before: first.ref, lineY: first.top };
      }
      return next ? { groupId: null, before: next.ref, lineY: last.bottom } : end;
    }
    return end;
  }

  // 行と行の隙間は、下の行の上半分として扱う。
  const index = rows.findIndex((row) => y < row.bottom);
  if (index < 0) return end;
  const row = rows[index];
  if (y < (row.top + row.bottom) / 2) {
    return {
      groupId: row.isGroup ? null : row.groupId,
      before: row.ref,
      lineY: row.top,
    };
  }
  const next = rows[index + 1];
  // 見出しの下と、グループの中の行の下は、同じグループの中。
  const groupId = row.groupId;
  const before =
    next && (groupId === null || (!next.isGroup && next.groupId === groupId)) ? next.ref : null;
  return { groupId, before, lineY: row.bottom };
}

/** 行が、`groupId` のグループの直下(null は一覧の直下)にあるか。 */
function isIn<R>(row: DragRow<R>, groupId: number | null): boolean {
  return groupId === null ? isTopLevel(row) : !row.isGroup && row.groupId === groupId;
}

/**
 * 移動先の「この項目の前」が移動する行自身なら、その後ろにある、動かない項目に
 * 読み替える。線の位置は変えない。`moving` は移動する行のキー。
 */
export function skipMoving<R>(
  rows: readonly DragRow<R>[],
  target: DropTarget<R>,
  moving: ReadonlySet<string>,
): DropTarget<R> {
  if (target.before === null) return target;
  const index = rows.findIndex((row) => row.ref === target.before);
  if (index < 0 || !moving.has(rows[index].key)) return target;
  const next = rows
    .slice(index + 1)
    .find((row) => !moving.has(row.key) && isIn(row, target.groupId));
  return { ...target, before: next?.ref ?? null };
}

/**
 * `moving` の行を `target` へ移しても、並びもグループも変わらないか。`target` は
 * `skipMoving` を通したもの。グループを動かすときの `moving` は、見出しと中の行。
 */
export function isUnchanged<R>(
  rows: readonly DragRow<R>[],
  moving: ReadonlySet<string>,
  target: DropTarget<R>,
): boolean {
  const moved = rows.filter((row) => moving.has(row.key));
  const rest = rows.filter((row) => !moving.has(row.key));
  const movesGroup = moved.some((row) => row.isGroup);
  let at = rest.length;
  if (target.before !== null) {
    at = rest.findIndex((row) => row.ref === target.before);
  } else if (target.groupId !== null) {
    // グループの末尾。見出し自身も groupId を持つので、空のグループでも決まる。
    at = rest.reduce((last, row, i) => (row.groupId === target.groupId ? i + 1 : last), at);
  }
  const next = [
    ...rest.slice(0, at),
    ...moved.map((row) => (movesGroup ? row : { ...row, groupId: target.groupId })),
    ...rest.slice(at),
  ];
  return next.every((row, i) => row.key === rows[i].key && row.groupId === rows[i].groupId);
}

/** 行の class に、掴めること、選択中、ドラッグ中であることを足す。 */
export function dragRowClass(
  base: string,
  dragKey?: string,
  dragged?: boolean,
  selected?: boolean,
): string {
  return [
    base,
    dragKey !== undefined && "drag-row",
    selected && "drag-row--selected",
    dragged && "drag-row--dragged",
  ]
    .filter(Boolean)
    .join(" ");
}
