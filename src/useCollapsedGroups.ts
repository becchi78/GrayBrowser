import { useEffect, useRef, useState } from "react";

// グループの開閉状態(閉じているグループの id)。左ペインと編集画面の、タグとフォルダで
// 使う。どこに覚えるかは load / save で決まる。
// load / save は、描画のたびに作り直されない関数を渡すこと(load は起動時に1回だけ呼ぶ)。
export function useCollapsedGroups(
  load: () => Promise<number[]>,
  save: (ids: number[]) => Promise<void>,
) {
  const [collapsed, setCollapsed] = useState<number[]>([]);
  // 読み込み前にユーザーが開閉したら、あとから届く保存済みの状態で上書きしない
  // (上書きすると、表示が直前の保存内容と食い違う)。
  const toggledRef = useRef(false);

  // 起動時に1回だけ読む(未保存なら全部開く)。
  useEffect(() => {
    let cancelled = false;
    load()
      .then((ids) => {
        if (!cancelled && !toggledRef.current) setCollapsed(ids);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [load]);

  function toggleGroup(groupId: number, existingIds: number[]) {
    const toggled = collapsed.includes(groupId)
      ? collapsed.filter((id) => id !== groupId)
      : [...collapsed, groupId];
    // 削除済みのグループの id は、保存のたびに落とす。残すと状態が溜まり続ける。
    const next = toggled.filter((id) => existingIds.includes(id));
    // Optimistic: the UI flips immediately; a failed save only costs
    // persistence across restarts, so it is logged rather than reverted.
    toggledRef.current = true;
    setCollapsed(next);
    save(next).catch((e) => console.error(e));
  }

  return { collapsed, toggleGroup };
}
