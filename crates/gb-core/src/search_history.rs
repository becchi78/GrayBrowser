//! Rules for the list of past search strings, newest first.

/// Enough to cover recent work while the suggestion list stays scannable.
pub const MAX_ENTRIES: usize = 20;

/// Returns `history` with `term` moved (or added) to the front. Surrounding
/// whitespace (including the ideographic space) is dropped so that visually
/// identical searches do not pile up; a blank `term` changes nothing.
pub fn add(history: &[String], term: &str) -> Vec<String> {
    let term = term.trim();
    if term.is_empty() {
        return history.to_vec();
    }
    std::iter::once(term.to_string())
        .chain(history.iter().filter(|t| *t != term).cloned())
        .take(MAX_ENTRIES)
        .collect()
}

pub fn remove(history: &[String], term: &str) -> Vec<String> {
    history.iter().filter(|t| *t != term).cloned().collect()
}

/// Reads a stored JSON value. History is a convenience, so an absent or
/// corrupt value reads as empty instead of failing the search box. A value that
/// parses but breaks the rules (hand-edited) is brought back within them.
pub fn parse_saved(raw: Option<&str>) -> Vec<String> {
    let stored: Vec<String> = raw
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();
    // Adding from oldest to newest keeps the order while applying every rule.
    stored
        .iter()
        .rev()
        .fold(Vec::new(), |history, term| add(&history, term))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(terms: &[&str]) -> Vec<String> {
        terms.iter().map(|t| t.to_string()).collect()
    }

    #[test]
    fn add_puts_the_trimmed_term_first() {
        assert_eq!(add(&list(&["a"]), " \u{3000}b c\t "), list(&["b c", "a"]));
    }

    #[test]
    fn add_ignores_blank_terms() {
        for blank in ["", "   ", "\u{3000}", "\t\n"] {
            assert_eq!(add(&list(&["a"]), blank), list(&["a"]), "{blank:?}");
        }
    }

    #[test]
    fn add_moves_an_existing_term_to_the_front_without_duplicating() {
        assert_eq!(add(&list(&["a", "b", "c"]), " c "), list(&["c", "a", "b"]));
        // Only identical strings are merged.
        assert_eq!(add(&list(&["a"]), "A"), list(&["A", "a"]));
    }

    #[test]
    fn add_keeps_at_most_the_newest_entries() {
        let mut history = Vec::new();
        for i in 0..=MAX_ENTRIES {
            history = add(&history, &i.to_string());
        }
        assert_eq!(MAX_ENTRIES, 20);
        assert_eq!(history.len(), 20);
        assert_eq!(history[0], "20");
        assert_eq!(history[19], "1");
    }

    #[test]
    fn remove_drops_only_the_matching_term() {
        assert_eq!(remove(&list(&["a", "b"]), "a"), list(&["b"]));
        assert_eq!(remove(&list(&["a", "b"]), "zzz"), list(&["a", "b"]));
        assert!(remove(&[], "a").is_empty());
    }

    #[test]
    fn parse_saved_reads_a_stored_list_in_order() {
        assert_eq!(parse_saved(Some(r#"["b","a"]"#)), list(&["b", "a"]));
    }

    #[test]
    fn parse_saved_treats_absent_or_corrupt_values_as_empty() {
        for raw in [
            None,
            Some(""),
            Some("{broken"),
            Some("null"),
            Some(r#"{"a":1}"#),
            Some("[1,2]"),
        ] {
            assert!(parse_saved(raw).is_empty(), "{raw:?}");
        }
    }

    #[test]
    fn parse_saved_normalizes_a_hand_edited_value() {
        assert_eq!(
            parse_saved(Some(r#"[" a ","","b","a"]"#)),
            list(&["a", "b"])
        );
        let many: Vec<String> = (0..30).map(|i| i.to_string()).collect();
        let parsed = parse_saved(Some(&serde_json::to_string(&many).unwrap()));
        assert_eq!(parsed, many[..MAX_ENTRIES].to_vec());
    }
}
