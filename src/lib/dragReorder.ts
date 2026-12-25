// ドラッグでの並べ替えの、ドロップ位置の判定。画面にも状態にも依存しない。
// 一覧は「グループなしの項目」と「見出しと中の項目」が縦に1列に並んだもの。

/** 一覧の1行。上から表示順に並べて渡す。 */
export interface DragRow<R> {
  /** 行を見分けるキー。 */
  key: string;
  /** 移動の対象・移動先の指定に使う値。 */
  ref: R;
  isGroup: boolean;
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

/** `target` が、いまの位置と同じ(移しても何も変わらない)か。 */
export function isCurrentPosition<R>(
  rows: readonly DragRow<R>[],
  dragged: DragRow<R>,
  target: DropTarget<R>,
): boolean {
  const index = rows.findIndex((row) => row.key === dragged.key);
  if (index < 0) return false;
  // いまの位置を「どのグループの、どの項目の前か」で表す。
  const groupId = dragged.isGroup ? null : dragged.groupId;
  const next = rows
    .slice(index + 1)
    .find((row) => (groupId === null ? isTopLevel(row) : !row.isGroup && row.groupId === groupId));
  if (target.groupId !== groupId) return false;
  return target.before === dragged.ref || target.before === (next?.ref ?? null);
}

/** 行の class に、掴めること(`dragKey` があるとき)と、ドラッグ中であることを足す。 */
export function dragRowClass(base: string, dragKey?: string, dragged?: boolean): string {
  if (dragKey === undefined) return base;
  return dragged ? `${base} drag-row drag-row--dragged` : `${base} drag-row`;
}
