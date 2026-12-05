// RatingBar.tsx（JSXを含むコンポーネントファイル）から切り出した、JSX非依存の
// 純粋関数/定数群。src/lib/sidebarResize.ts と同じ
// パターン（コンポーネント側からimportして使う）。

/**
 * 絞り込みに使える評価の選択肢。0は「未設定」(評価を付けていない、または外した動画)。
 * 星のラベルは`StarRating`の入力用★列と同じ「★をN個並べる」表記に揃える。
 */
export const RATING_FILTER_OPTIONS: { value: number; label: string }[] = [0, 1, 2, 3, 4, 5].map(
  (value) => ({ value, label: ratingLabel(value) }),
);

/** 評価の表示。左ペインの選択肢と絞り込み中バーのチップで同じ表記にする。 */
export function ratingLabel(value: number): string {
  // 0は★が0個で空文字になり、何を選んでいるか読めないので、言葉で表す。
  return value === 0 ? "未設定" : "★".repeat(value);
}

/**
 * 有効な評価の集合に対して`value`の有効/無効を切り替えた、新しい配列を返す
 * (入力は変更しない)。結果は常に昇順にそろえる: クリック順で配列の中身が
 * 変わると、同じ集合なのに再取得が走ってしまうため。
 */
export function toggleRating(ratings: readonly number[], value: number): number[] {
  const next = ratings.includes(value)
    ? ratings.filter((r) => r !== value)
    : [...ratings, value];
  return next.sort((a, b) => a - b);
}
