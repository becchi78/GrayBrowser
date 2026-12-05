import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { addSearchHistory, clearSearchHistory, listSearchHistory, removeSearchHistory } from "../api";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

const DEBOUNCE_MS = 200;

// 日本語変換中のキー(確定の Enter、取り消しの Escape、候補を選ぶ矢印)は IME の
// ものなので、扱わない。確定のキーは isComposing が false で keyCode 229 に
// なる場合があるので、両方を見る。
function isImeKey(e: KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

// Forwards the raw, unparsed search string upward after a trailing-edge
// debounce -- term-splitting/substring-matching logic lives entirely in
// gb_core::search + the backend query layer (list_videos_filtered), never
// duplicated here.
export function SearchBox({ value, onChange }: Props) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  // 欄に残っている検索語で絞ると、開き直したときに別の履歴を選べないので、
  // 開いてから文字を変えるまでは全件を出す。
  const [filtering, setFiltering] = useState(false);
  // -1 はどの候補も選んでいない(入力欄そのものにいる)状態。
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = useId();

  const needle = filtering ? draft.trim().toLowerCase() : "";
  const candidates = history.filter((term) => term.toLowerCase().includes(needle));
  const expanded = open && candidates.length > 0;
  const active = expanded && activeIndex < candidates.length ? activeIndex : -1;
  const optionId = (index: number) => `${listId}-${index}`;
  const activeId = active >= 0 ? optionId(active) : undefined;

  useEffect(() => {
    const timer = setTimeout(() => {
      if (draft !== value) onChange(draft);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // Only re-debounce when the user's own typing (draft) changes -- not
    // when `value`/`onChange` change as a side effect of that same commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  // 履歴は補助なので、読み書きに失敗しても検索は続けられるようログに残すだけにする。
  function remember(term: string) {
    if (term.trim() === "") return;
    addSearchHistory(term)
      .then(setHistory)
      .catch((e) => console.error(e));
  }

  // 開いている一覧には何もしないので、絞り込みと選択中の位置は保たれる。
  function openList() {
    if (open) return;
    setOpen(true);
    setFiltering(false);
    setActiveIndex(-1);
  }

  function handleFocus() {
    openList();
    listSearchHistory()
      .then(setHistory)
      .catch((e) => console.error(e));
  }

  // 選んだ語は入力途中ではないので、デバウンスを待たずに検索する。
  function select(term: string) {
    setDraft(term);
    onChange(term);
    setOpen(false);
    remember(term);
  }

  // 削除ボタンは押すと消えるので、フォーカスを入力欄へ戻して一覧を開いたままにする。
  function handleRemove(term: string) {
    inputRef.current?.focus();
    setActiveIndex(-1);
    removeSearchHistory(term)
      .then(setHistory)
      .catch((e) => console.error(e));
  }

  function handleClearHistory() {
    inputRef.current?.focus();
    clearSearchHistory()
      .then(() => setHistory([]))
      .catch((e) => console.error(e));
  }

  // クリアは明示操作なのでデバウンスを待たず即座に一覧へ反映する。
  // 後から走るデバウンスのタイマーは draft === value になっていて何もしない。
  function handleClear() {
    setDraft("");
    onChange("");
    inputRef.current?.focus();
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // 修飾キー付きの矢印は、入力欄の文字選択やカーソル移動に任せる。
    if (isImeKey(e) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === "Enter") {
      if (active >= 0) {
        select(candidates[active]);
      } else {
        setOpen(false);
        remember(draft);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (candidates.length === 0) return;
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      // 入力欄(-1)を含めて巡回する。
      const step = e.key === "ArrowDown" ? 1 : -1;
      const slots = candidates.length + 1;
      setActiveIndex(((active + 1 + step + slots) % slots) - 1);
    }
  }

  // 一覧を閉じるのに使った Escape は、背後の document のリスナーへ伝えない。
  // 閉じているときは何もしない。
  function handleEscape(e: KeyboardEvent) {
    if (e.key !== "Escape" || isImeKey(e) || !expanded) return;
    e.preventDefault();
    e.stopPropagation();
    inputRef.current?.focus();
    setOpen(false);
  }

  return (
    <div
      className="search-box-wrap"
      onKeyDown={handleEscape}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <input
        ref={inputRef}
        type="text"
        className="search-box"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setOpen(true);
          setFiltering(true);
          setActiveIndex(-1);
        }}
        onFocus={handleFocus}
        // Escape などで閉じたあと、フォーカスしたままでも開き直せるようにする。
        onClick={openList}
        onKeyDown={handleInputKeyDown}
        placeholder="検索..."
        aria-label="検索"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={activeId}
        autoComplete="off"
        data-testid="header-search-input"
      />
      {draft !== "" && (
        <button
          type="button"
          className="search-box-clear"
          onClick={handleClear}
          aria-label="検索をクリア"
          data-testid="header-search-clear"
        >
          ✕
        </button>
      )}
      {expanded && (
        <div
          className="search-history"
          data-testid="search-history"
          // 候補を押しても入力欄のフォーカスを保つ(外れると、クリックが届く前に閉じる)。
          onMouseDown={(e) => e.preventDefault()}
        >
          <ul className="search-history-list" id={listId} role="listbox" aria-label="検索履歴">
            {candidates.map((term, index) => (
              <li
                key={term}
                role="presentation"
                className={
                  index === active
                    ? "search-history-row search-history-row--active"
                    : "search-history-row"
                }
              >
                <button
                  type="button"
                  role="option"
                  id={optionId(index)}
                  aria-selected={index === active}
                  tabIndex={-1}
                  className="search-history-button search-history-term"
                  title={term}
                  onClick={() => select(term)}
                >
                  {term}
                </button>
                <button
                  type="button"
                  className="search-history-button search-history-remove"
                  aria-label={`履歴から「${term}」を削除`}
                  title="履歴から削除"
                  onClick={() => handleRemove(term)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="search-history-button search-history-clear"
            onClick={handleClearHistory}
          >
            履歴をすべて削除
          </button>
        </div>
      )}
    </div>
  );
}
