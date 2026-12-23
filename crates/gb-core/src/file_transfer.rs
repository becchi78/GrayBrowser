//! Which registered videos can be handed to another application, the memory
//! layout of the clipboard's file list, and the layout of the drag image.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// A registered video that was asked to be copied or dragged.
#[derive(Debug, Clone)]
pub struct TransferCandidate {
    pub file_path: String,
    pub offline: bool,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct TransferSelection {
    pub paths: Vec<PathBuf>,
    /// Candidates left out because there is no file to hand over.
    pub skipped: usize,
}

/// Leaves out offline videos, unresolved `::label\...` paths and files that
/// `exists` does not find. A path shared by several candidates is taken once.
/// The returned paths use backslashes only, as the Windows shell requires.
pub fn select_transfer_paths(
    candidates: &[TransferCandidate],
    exists: impl Fn(&Path) -> bool,
) -> TransferSelection {
    let mut selection = TransferSelection::default();
    let mut seen = HashSet::new();
    for candidate in candidates {
        let raw = candidate.file_path.as_str();
        if candidate.offline || raw.trim().is_empty() || raw.starts_with("::") {
            selection.skipped += 1;
            continue;
        }
        let path = PathBuf::from(raw.replace('/', "\\"));
        if !seen.insert(path.clone()) {
            continue;
        }
        if exists(&path) {
            selection.paths.push(path);
        } else {
            selection.skipped += 1;
        }
    }
    selection
}

/// Size of the `DROPFILES` header; the file list starts right after it.
const DROPFILES_HEADER_LEN: u32 = 20;

/// Builds the `CF_HDROP` payload: a `DROPFILES` header (`pFiles`, `pt`,
/// `fNC`, `fWide`) followed by NUL-terminated UTF-16LE paths and one more
/// NUL that ends the list.
pub fn build_dropfiles<S: AsRef<str>>(paths: &[S]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DROPFILES_HEADER_LEN.to_le_bytes());
    bytes.extend_from_slice(&[0; 12]); // pt.x, pt.y, fNC
    bytes.extend_from_slice(&1u32.to_le_bytes()); // fWide
    for path in paths {
        for unit in path.as_ref().encode_utf16().chain(std::iter::once(0)) {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
    }
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes
}

/// The picture that follows the pointer during a drag.
#[derive(Debug, PartialEq, Eq)]
pub struct DragImage {
    /// Premultiplied BGRA, rows from top to bottom.
    pub pixels: Vec<u8>,
    pub width: usize,
    pub height: usize,
    /// The pointer's position inside the image.
    pub cursor: (usize, usize),
}

/// Puts `thumbnail` (BGRA, top to bottom) above the pointer, centred, with
/// `gap` transparent rows between them, so that the pointer and the copy/move
/// badge that the system draws below and to the right of it stay readable.
/// A thumbnail without any alpha is treated as opaque, not invisible.
pub fn place_above_pointer(thumbnail: &[u8], width: usize, gap: usize) -> DragImage {
    let mut pixels = thumbnail.to_vec();
    if pixels.as_chunks::<4>().0.iter().all(|p| p[3] == 0) {
        pixels
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .for_each(|p| p[3] = 0xff);
    }
    let gap = gap.max(1);
    let height = thumbnail.len() / (width * 4).max(1) + gap;
    pixels.resize(width * height * 4, 0);
    DragImage {
        pixels,
        width,
        height,
        cursor: (width / 2, height - 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn online(path: &str) -> TransferCandidate {
        TransferCandidate {
            file_path: path.to_string(),
            offline: false,
        }
    }

    fn decode_list(bytes: &[u8]) -> Vec<String> {
        let units: Vec<u16> = bytes[20..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        assert_eq!(units.last(), Some(&0));
        units[..units.len() - 1]
            .split_inclusive(|&u| u == 0)
            .map(|s| String::from_utf16(&s[..s.len() - 1]).unwrap())
            .collect()
    }

    #[test]
    fn keeps_existing_online_paths_in_order() {
        let got = select_transfer_paths(&[online(r"D:\b.mp4"), online(r"E:\x\a.mp4")], |_| true);
        assert_eq!(
            got.paths,
            vec![PathBuf::from(r"D:\b.mp4"), PathBuf::from(r"E:\x\a.mp4")]
        );
        assert_eq!(got.skipped, 0);
    }

    #[test]
    fn skips_offline_unresolved_empty_and_missing() {
        let offline = TransferCandidate {
            file_path: r"D:\off.mp4".into(),
            offline: true,
        };
        let got = select_transfer_paths(
            &[
                offline,
                online(r"::NAS\a.mp4"),
                online(""),
                online("  "),
                online(r"D:\missing.mp4"),
                online(r"D:\ok.mp4"),
            ],
            |p| p != Path::new(r"D:\missing.mp4"),
        );
        assert_eq!(got.paths, vec![PathBuf::from(r"D:\ok.mp4")]);
        assert_eq!(got.skipped, 5);
    }

    #[test]
    fn normalizes_slashes_and_takes_a_shared_path_once() {
        let got = select_transfer_paths(&[online("D:/v/a.mp4"), online(r"D:\v\a.mp4")], |_| true);
        assert_eq!(got.paths.len(), 1);
        assert_eq!(got.paths[0].to_str(), Some(r"D:\v\a.mp4"));
        assert_eq!(got.skipped, 0);
    }

    #[test]
    fn no_candidates_selects_nothing() {
        assert_eq!(
            select_transfer_paths(&[], |_| true),
            TransferSelection::default()
        );
    }

    #[test]
    fn dropfiles_header_marks_a_wide_list_after_20_bytes() {
        let bytes = build_dropfiles(&["a"]);
        assert_eq!(&bytes[0..4], &20u32.to_le_bytes());
        assert_eq!(&bytes[4..16], &[0; 12]);
        assert_eq!(&bytes[16..20], &1u32.to_le_bytes());
        // 'a', NUL, NUL
        assert_eq!(&bytes[20..], &[b'a', 0, 0, 0, 0, 0]);
    }

    #[test]
    fn dropfiles_round_trips_japanese_special_and_long_paths() {
        let long = format!(r"D:\{}\a.mp4", "長".repeat(300));
        let paths = [
            r"D:\動画 一覧\旅行.mp4".to_string(),
            r"\\nas\share\①㈱髙﨑𠮷.mp4".to_string(),
            long,
        ];
        assert_eq!(decode_list(&build_dropfiles(&paths)), paths);
    }

    #[test]
    fn drag_image_keeps_the_thumbnail_above_the_pointer() {
        let thumbnail = [10, 20, 30, 255, 40, 50, 60, 128];
        let image = place_above_pointer(&thumbnail, 2, 3);
        assert_eq!((image.width, image.height), (2, 4));
        assert_eq!(image.cursor, (1, 3));
        assert_eq!(&image.pixels[..8], &thumbnail);
        assert!(image.pixels[8..].iter().all(|&b| b == 0));
    }

    #[test]
    fn drag_image_without_alpha_is_made_opaque() {
        let image = place_above_pointer(&[1, 2, 3, 0, 4, 5, 6, 0], 1, 1);
        assert_eq!(&image.pixels[..8], &[1, 2, 3, 255, 4, 5, 6, 255]);
        assert_eq!(&image.pixels[8..], &[0; 4]);
    }

    #[test]
    fn drag_image_leaves_at_least_one_row_for_the_pointer() {
        let image = place_above_pointer(&[1, 2, 3, 255], 1, 0);
        assert_eq!(image.height, 2);
        assert_eq!(image.cursor, (0, 1));
    }
}
