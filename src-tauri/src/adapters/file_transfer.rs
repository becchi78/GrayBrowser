//! Real `FileTransfer`: `CF_HDROP` on the clipboard, and a shell drag of the
//! files' shell items.
//!
//! Paths are passed without the `\\?\` prefix because the shell APIs and the
//! receivers of a file list do not accept that form.

use std::mem::ManuallyDrop;
use std::path::{Path, PathBuf};
use std::time::Duration;

use gb_core::file_transfer::{build_dropfiles, place_above_pointer, DragImage};
use gb_core::ports::file_transfer::{FileTransfer, TransferError, TransferKind};
use windows::core::{w, Interface, HSTRING};
use windows::Win32::Foundation::{GlobalFree, COLORREF, HANDLE, HGLOBAL, HWND, POINT, SIZE};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP,
    BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::System::Com::{
    CoCreateInstance, IDataObject, CLSCTX_INPROC_SERVER, DVASPECT_CONTENT, FORMATETC, STGMEDIUM,
    STGMEDIUM_0, TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    OleInitialize, OleUninitialize, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_MOVE,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_DataObject, CLSID_DragDropHelper, IDataObjectAsyncCapability, IDragSourceHelper2, ILFree,
    IShellItemImageFactory, SHCreateItemFromParsingName, SHCreateShellItemArrayFromIDLists,
    SHCreateThreadRef, SHDoDragDrop, SHGetThreadRef, SHParseDisplayName, SHSetThreadRef,
    DSH_ALLOWDROPDESCRIPTIONTEXT, SHDRAGIMAGE, SIIGBF_RESIZETOFIT,
};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

pub struct RealFileTransfer {
    /// The app's main window, as a raw handle so the adapter can move between
    /// threads.
    hwnd: isize,
}

impl RealFileTransfer {
    pub fn new(hwnd: isize) -> Self {
        Self { hwnd }
    }

    fn hwnd(&self) -> HWND {
        HWND(self.hwnd as *mut core::ffi::c_void)
    }
}

impl FileTransfer for RealFileTransfer {
    fn set_clipboard(&self, paths: &[PathBuf], kind: TransferKind) -> Result<(), TransferError> {
        write_clipboard(self.hwnd(), paths, kind)
            .map_err(|e| TransferError::Clipboard(e.to_string()))
    }

    fn start_drag(&self, paths: &[PathBuf]) -> Result<(), TransferError> {
        drag(self.hwnd(), paths).map_err(|e| TransferError::Drag(e.to_string()))
    }
}

/// Effects a drag target may apply. Explorer turns Shift into a move and Ctrl
/// into a copy by itself; the data object states copy as the preference for a
/// drag without modifiers.
fn allowed_drag_effects() -> DROPEFFECT {
    DROPEFFECT_COPY | DROPEFFECT_MOVE
}

/// The effect a paste of the clipboard content applies.
fn effect_for(kind: TransferKind) -> DROPEFFECT {
    match kind {
        TransferKind::Copy => DROPEFFECT_COPY,
        TransferKind::Cut => DROPEFFECT_MOVE,
    }
}

/// A movable global memory block that is freed unless its ownership was passed
/// on to the clipboard or a data object.
struct GlobalBlock(Option<HGLOBAL>);

impl GlobalBlock {
    fn new(bytes: &[u8]) -> windows::core::Result<Self> {
        // SAFETY: the block is exactly `bytes.len()` long and is only written
        // while locked.
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
            let block = Self(Some(handle));
            let target = GlobalLock(handle);
            if target.is_null() {
                return Err(windows::core::Error::from_thread());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), target.cast::<u8>(), bytes.len());
            // Reports an "error" when the lock count reaches zero.
            let _ = GlobalUnlock(handle);
            Ok(block)
        }
    }

    fn handle(&self) -> HGLOBAL {
        self.0.unwrap_or_default()
    }

    fn release(mut self) {
        self.0 = None;
    }
}

impl Drop for GlobalBlock {
    fn drop(&mut self) {
        if let Some(handle) = self.0.take() {
            // SAFETY: still owned by us.
            unsafe {
                let _ = GlobalFree(Some(handle));
            }
        }
    }
}

struct OpenedClipboard;

impl OpenedClipboard {
    /// Another process may hold the clipboard for a moment, so retry briefly.
    fn open(owner: HWND) -> windows::core::Result<Self> {
        let mut attempts = 0;
        loop {
            // SAFETY: `owner` is the app's own window.
            match unsafe { OpenClipboard(Some(owner)) } {
                Ok(()) => return Ok(Self),
                Err(e) if attempts >= 10 => return Err(e),
                Err(_) => {
                    attempts += 1;
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
        }
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        // SAFETY: opened by `open` on this thread.
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn preferred_effect_format() -> windows::core::Result<u16> {
    // SAFETY: the name is a NUL-terminated literal.
    let format = unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) };
    u16::try_from(format)
        .ok()
        .filter(|&f| f != 0)
        .ok_or_else(windows::core::Error::from_thread)
}

/// Writes plain global memory rather than an OLE data object, so the content
/// stays on the clipboard after the app exits.
fn write_clipboard(
    owner: HWND,
    paths: &[PathBuf],
    kind: TransferKind,
) -> windows::core::Result<()> {
    let names: Vec<String> = paths
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let effect = effect_for(kind);
    let files = GlobalBlock::new(&build_dropfiles(&names))?;
    let preferred = GlobalBlock::new(&effect.0.to_le_bytes())?;
    let preferred_format = preferred_effect_format()?;

    let _clipboard = OpenedClipboard::open(owner)?;
    // SAFETY: the clipboard is open; it takes over each block it accepts.
    unsafe {
        EmptyClipboard()?;
        SetClipboardData(u32::from(CF_HDROP.0), Some(HANDLE(files.handle().0)))?;
        files.release();
        SetClipboardData(
            u32::from(preferred_format),
            Some(HANDLE(preferred.handle().0)),
        )?;
        preferred.release();
    }
    Ok(())
}

/// Shell item ID lists, freed on drop.
struct ItemIdLists(Vec<*const ITEMIDLIST>);

impl ItemIdLists {
    fn parse(paths: &[PathBuf]) -> windows::core::Result<Self> {
        let mut lists = Self(Vec::with_capacity(paths.len()));
        for path in paths {
            let mut list = std::ptr::null_mut();
            // SAFETY: `list` receives an allocation that `Drop` frees.
            unsafe {
                SHParseDisplayName(&HSTRING::from(path.as_path()), None, &mut list, 0, None)?;
            }
            lists.0.push(list);
        }
        Ok(lists)
    }
}

impl Drop for ItemIdLists {
    fn drop(&mut self) {
        for &list in &self.0 {
            // SAFETY: allocated by `SHParseDisplayName`, freed once.
            unsafe { ILFree(Some(list)) };
        }
    }
}

/// Gives the calling thread a thread reference unless it already has one.
/// Without it the shell data object ignores a request for asynchronous mode,
/// and the drop target copies or moves the files while the drag call, and with
/// it the UI thread, is still blocked.
fn ensure_thread_ref() -> windows::core::Result<()> {
    // SAFETY: the shell keeps using the counter and the reference without
    // owning either, so both are leaked. That happens once per thread, and the
    // thread that drags lives as long as the process.
    unsafe {
        if SHGetThreadRef().is_ok() {
            return Ok(());
        }
        let count: &'static mut i32 = Box::leak(Box::new(0));
        let mut reference = None;
        SHCreateThreadRef(count, &mut reference)?;
        SHSetThreadRef(reference.as_ref())?;
        std::mem::forget(reference);
    }
    Ok(())
}

/// Lets the drop target transfer the files after the drag call has returned.
fn enable_async_mode(data: &IDataObject) -> windows::core::Result<()> {
    // SAFETY: a plain call on a live data object.
    unsafe {
        data.cast::<IDataObjectAsyncCapability>()?
            .SetAsyncMode(true)
    }
}

/// The shell's own data object for the files, built from a shell item array so
/// that one object can hold files from different folders and drives.
/// (`SHCreateDataObject` with desktop-relative ID lists offers no `CF_HDROP`.)
fn create_data_object(paths: &[PathBuf]) -> windows::core::Result<IDataObject> {
    // Has to precede the creation of the data object. A failure only leaves
    // the app unresponsive during the transfer, so the drag still goes ahead.
    if let Err(e) = ensure_thread_ref() {
        log::warn!("failed to set a thread reference: {e}");
    }
    let lists = ItemIdLists::parse(paths)?;
    // SAFETY: the lists stay alive for the call, which copies them.
    let data: IDataObject = unsafe {
        SHCreateShellItemArrayFromIDLists(&lists.0)?.BindToHandler(None, &BHID_DataObject)?
    };
    set_preferred_effect(&data, DROPEFFECT_COPY)?;
    if let Err(e) = enable_async_mode(&data) {
        log::warn!("failed to enable asynchronous transfer: {e}");
    }
    Ok(data)
}

fn set_preferred_effect(data: &IDataObject, effect: DROPEFFECT) -> windows::core::Result<()> {
    let block = GlobalBlock::new(&effect.0.to_le_bytes())?;
    let format = FORMATETC {
        cfFormat: preferred_effect_format()?,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let medium = STGMEDIUM {
        tymed: TYMED_HGLOBAL.0 as u32,
        u: STGMEDIUM_0 {
            hGlobal: block.handle(),
        },
        pUnkForRelease: ManuallyDrop::new(None),
    };
    // SAFETY: with `frelease` set, the data object frees the block once it has
    // accepted it.
    unsafe { data.SetData(&format, &medium, true)? };
    block.release();
    Ok(())
}

/// Longest side of the dragged thumbnail and its distance from the pointer, at
/// 96 DPI.
const DRAG_IMAGE_SIZE: u32 = 96;
const DRAG_IMAGE_GAP: u32 = 8;

fn bitmap_header(width: i32, height: i32) -> BITMAPINFO {
    BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative: rows run from top to bottom.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    }
}

struct Bitmap(HBITMAP);

impl Drop for Bitmap {
    fn drop(&mut self) {
        // SAFETY: owned by us; ownership is given up with `mem::forget`.
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

/// The shell's thumbnail (or icon) of `path`, as BGRA rows and their width.
fn thumbnail_pixels(path: &Path, size: i32) -> windows::core::Result<(Vec<u8>, usize)> {
    // SAFETY: the bitmap is owned by us, and the buffer handed to `GetDIBits`
    // holds exactly the 32-bit rows described by the header.
    unsafe {
        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
        let source = Bitmap(factory.GetImage(SIZE { cx: size, cy: size }, SIIGBF_RESIZETOFIT)?);
        let mut info = BITMAP::default();
        let info_len = std::mem::size_of::<BITMAP>() as i32;
        if GetObjectW(source.0.into(), info_len, Some((&raw mut info).cast())) == 0 {
            return Err(windows::core::Error::from_thread());
        }
        let (width, height) = (info.bmWidth, info.bmHeight.abs());
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        let mut header = bitmap_header(width, height);
        let dc = CreateCompatibleDC(None);
        let lines = GetDIBits(
            dc,
            source.0,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut header,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(dc);
        if lines != height {
            return Err(windows::core::Error::from_thread());
        }
        Ok((pixels, width as usize))
    }
}

fn create_bitmap(image: &DragImage) -> windows::core::Result<Bitmap> {
    let header = bitmap_header(image.width as i32, image.height as i32);
    let mut bits = std::ptr::null_mut();
    // SAFETY: the section has room for exactly `image.pixels`.
    unsafe {
        let bitmap = Bitmap(CreateDIBSection(
            None,
            &header,
            DIB_RGB_COLORS,
            &mut bits,
            None,
            0,
        )?);
        std::ptr::copy_nonoverlapping(image.pixels.as_ptr(), bits.cast(), image.pixels.len());
        Ok(bitmap)
    }
}

/// Replaces the shell's default drag image, which covers the pointer and the
/// copy/move badge, with one that sits above the pointer, and lets targets
/// show a description such as the destination folder next to it.
fn set_drag_image(data: &IDataObject, first_file: &Path, dpi: u32) -> windows::core::Result<()> {
    // A DPI of 0 means the window handle was not accepted.
    let dpi = if dpi == 0 { 96 } else { dpi };
    let scaled = |value: u32| value * dpi / 96;
    let (pixels, width) = thumbnail_pixels(first_file, scaled(DRAG_IMAGE_SIZE) as i32)?;
    let image = place_above_pointer(&pixels, width, scaled(DRAG_IMAGE_GAP) as usize);
    let bitmap = create_bitmap(&image)?;
    let drag_image = SHDRAGIMAGE {
        sizeDragImage: SIZE {
            cx: image.width as i32,
            cy: image.height as i32,
        },
        ptOffset: POINT {
            x: image.cursor.0 as i32,
            y: image.cursor.1 as i32,
        },
        hbmpDragImage: bitmap.0,
        // No color key: transparency comes from the alpha channel.
        crColorKey: COLORREF(u32::MAX),
    };
    // SAFETY: COM is initialized on this thread. The helper takes over the
    // bitmap only when it succeeds.
    unsafe {
        let helper: IDragSourceHelper2 =
            CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER)?;
        // Has to precede the initialization of the image.
        if let Err(e) = helper.SetFlags(DSH_ALLOWDROPDESCRIPTIONTEXT.0 as u32) {
            log::warn!("failed to enable drop descriptions: {e}");
        }
        helper.InitializeFromBitmap(&drag_image, data)?;
    }
    std::mem::forget(bitmap);
    Ok(())
}

fn primary_button_is_down() -> bool {
    // SAFETY: plain queries of input state. `GetAsyncKeyState` reports
    // physical buttons, so swapped buttons have to be accounted for.
    unsafe {
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
            VK_RBUTTON
        } else {
            VK_LBUTTON
        };
        GetAsyncKeyState(i32::from(key.0)) < 0
    }
}

struct Ole;

impl Ole {
    fn initialize() -> windows::core::Result<Self> {
        // SAFETY: balanced by `OleUninitialize` in `Drop` on the same thread.
        unsafe { OleInitialize(None)? };
        Ok(Self)
    }
}

impl Drop for Ole {
    fn drop(&mut self) {
        // SAFETY: see `initialize`.
        unsafe { OleUninitialize() };
    }
}

fn drag(owner: HWND, paths: &[PathBuf]) -> windows::core::Result<()> {
    let _ole = Ole::initialize()?;
    let data = create_data_object(paths)?;
    if let Some(first) = paths.first() {
        // SAFETY: a plain query about the app's own window.
        let dpi = unsafe { GetDpiForWindow(owner) };
        // The drag works without it, so a failure only changes its look.
        if let Err(e) = set_drag_image(&data, first, dpi) {
            log::warn!("failed to set the drag image: {e}");
        }
    }
    // The request reaches this thread after the gesture started. If the button
    // is already up, a drag started now would drop wherever the pointer is.
    if !primary_button_is_down() {
        return Ok(());
    }
    // SAFETY: called on the UI thread with OLE initialized. A null drop source
    // selects the shell's default one and its drag image.
    unsafe {
        SHDoDragDrop(Some(owner), &data, None, allowed_drag_effects())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Ole::ReleaseStgMedium;
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    /// Reads the file list back the way a drop target does.
    fn dropped_files(data: &IDataObject) -> Vec<PathBuf> {
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        // SAFETY: the medium is an HGLOBAL holding a DROPFILES block and is
        // released after reading.
        unsafe {
            let mut medium = data.GetData(&format).expect("CF_HDROP");
            let drop = HDROP(medium.u.hGlobal.0);
            let count = DragQueryFileW(drop, u32::MAX, None);
            let files = (0..count)
                .map(|i| {
                    let mut buf = vec![0u16; 1024];
                    let len = DragQueryFileW(drop, i, Some(&mut buf)) as usize;
                    PathBuf::from(String::from_utf16(&buf[..len]).unwrap())
                })
                .collect();
            ReleaseStgMedium(&mut medium);
            files
        }
    }

    #[test]
    fn only_cut_asks_the_paste_to_move_the_files() {
        assert_eq!(effect_for(TransferKind::Copy), DROPEFFECT_COPY);
        assert_eq!(effect_for(TransferKind::Cut), DROPEFFECT_MOVE);
    }

    #[test]
    fn data_object_lists_files_from_different_folders() {
        let _ole = Ole::initialize().unwrap();
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let paths = vec![first.path().join("動画 ①.mp4"), second.path().join("b.mp4")];
        for path in &paths {
            std::fs::write(path, b"x").unwrap();
        }

        let data = create_data_object(&paths).unwrap();
        let got = dropped_files(&data);

        // The temp dir may be given in its short (8.3) form.
        let canonical = |v: &[PathBuf]| -> Vec<PathBuf> {
            v.iter().map(|p| p.canonicalize().unwrap()).collect()
        };
        assert_eq!(canonical(&got), canonical(&paths));
    }

    #[test]
    fn data_object_states_copy_as_the_preferred_effect() {
        let _ole = Ole::initialize().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.mp4");
        std::fs::write(&file, b"x").unwrap();

        let data = create_data_object(&[file]).unwrap();
        let format = FORMATETC {
            cfFormat: preferred_effect_format().unwrap(),
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        // SAFETY: the medium is an HGLOBAL holding one DWORD.
        unsafe {
            let mut medium = data.GetData(&format).unwrap();
            let value = GlobalLock(medium.u.hGlobal).cast::<u32>().read_unaligned();
            let _ = GlobalUnlock(medium.u.hGlobal);
            ReleaseStgMedium(&mut medium);
            assert_eq!(value, DROPEFFECT_COPY.0);
        }
    }

    #[test]
    fn data_object_lets_the_target_transfer_in_the_background() {
        let _ole = Ole::initialize().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.mp4");
        std::fs::write(&file, b"x").unwrap();

        let data = create_data_object(&[file]).unwrap();

        // SAFETY: a plain query on a live data object.
        let asynchronous = unsafe {
            data.cast::<IDataObjectAsyncCapability>()
                .unwrap()
                .GetAsyncMode()
                .unwrap()
        };
        assert!(asynchronous.as_bool());
    }

    #[test]
    fn data_object_carries_a_drag_image_placed_above_the_pointer() {
        let _ole = Ole::initialize().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.mp4");
        std::fs::write(&file, b"x").unwrap();
        let data = create_data_object(std::slice::from_ref(&file)).unwrap();

        set_drag_image(&data, &file, 96).unwrap();

        // SAFETY: the name is a NUL-terminated literal; the medium is an
        // HGLOBAL that starts with the image size and the pointer offset.
        unsafe {
            let format = FORMATETC {
                cfFormat: RegisterClipboardFormatW(w!("DragImageBits")) as u16,
                ptd: std::ptr::null_mut(),
                dwAspect: DVASPECT_CONTENT.0,
                lindex: -1,
                tymed: TYMED_HGLOBAL.0 as u32,
            };
            let mut medium = data.GetData(&format).expect("DragImageBits");
            let [width, height, x, y] = GlobalLock(medium.u.hGlobal)
                .cast::<[i32; 4]>()
                .read_unaligned();
            let _ = GlobalUnlock(medium.u.hGlobal);
            ReleaseStgMedium(&mut medium);
            assert!(width > 0 && width <= 96, "width {width}");
            assert!(height > 8 && height <= 104, "height {height}");
            assert_eq!((x, y), (width / 2, height - 1));
        }
    }
}
