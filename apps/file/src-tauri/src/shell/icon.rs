//! Windows가 쓰는 파일 아이콘을 PNG로 바꾼다.
use std::path::Path;
use std::sync::Mutex;

use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};
use windows::core::HSTRING;

/// 여러 스레드가 동시에 부르면 SHGetFileInfo가 가끔 실패하므로 한 번에 하나씩 부른다.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// `real`이 거짓이면 파일을 읽지 않고 확장자만으로 정한다.
pub fn png(path: &Path, is_dir: bool, real: bool) -> Option<Vec<u8>> {
    let _turn = crate::host::lock(&ONE_AT_A_TIME);
    // 앱이 켜지는 동안에는 다른 일을 하던 셸이 잠깐 실패할 때가 있다. 한 번 비면 내내 비어 보이므로 다시 묻는다.
    (0..5).find_map(|attempt| {
        std::thread::sleep(std::time::Duration::from_millis(attempt * 30));
        ask(path, is_dir, real)
    })
}

fn ask(path: &Path, is_dir: bool, real: bool) -> Option<Vec<u8>> {
    unsafe {
        let mut info = SHFILEINFOW::default();
        let attributes = if is_dir { FILE_ATTRIBUTE_DIRECTORY } else { FILE_ATTRIBUTE_NORMAL };
        let mut flags = SHGFI_ICON | SHGFI_LARGEICON;
        if !real {
            flags |= SHGFI_USEFILEATTRIBUTES;
        }
        let size = size_of::<SHFILEINFOW>() as u32;
        if SHGetFileInfoW(&HSTRING::from(path), attributes, Some(&mut info), size, flags) == 0
            || info.hIcon.is_invalid()
        {
            return None;
        }
        let pixels = rgba(info.hIcon);
        let _ = DestroyIcon(info.hIcon);
        let (bytes, width, height) = pixels?;
        encode(&bytes, width, height)
    }
}

unsafe fn rgba(icon: HICON) -> Option<(Vec<u8>, u32, u32)> {
    unsafe {
        let mut parts = ICONINFO::default();
        GetIconInfo(icon, &mut parts).ok()?;
        let mut bitmap = BITMAP::default();
        GetObjectW(parts.hbmColor.into(), size_of::<BITMAP>() as i32, Some((&raw mut bitmap).cast()));
        let (width, height) = (bitmap.bmWidth, bitmap.bmHeight);
        let mut bytes = vec![0u8; (width.max(0) * height.max(0) * 4) as usize];
        let mut header = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let screen = GetDC(None);
        let copied = GetDIBits(
            screen,
            parts.hbmColor,
            0,
            height as u32,
            Some(bytes.as_mut_ptr().cast()),
            &mut header,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, screen);
        let _ = DeleteObject(parts.hbmColor.into());
        let _ = DeleteObject(parts.hbmMask.into());
        if copied == 0 || bytes.is_empty() {
            return None;
        }
        // 투명도가 없는 옛 아이콘은 전부 0으로 나온다.
        let opaque = bytes.as_chunks::<4>().0.iter().all(|pixel| pixel[3] == 0);
        for pixel in bytes.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            if opaque {
                pixel[3] = 255;
            }
        }
        Some((bytes, width as u32, height as u32))
    }
}

fn encode(bytes: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().ok()?.write_image_data(bytes).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_icons_for_simultaneous_requests() {
        let threads: Vec<_> = (0..24)
            .map(|index| {
                let path = if index % 2 == 0 { "C:\\" } else { "x.txt" };
                std::thread::spawn(move || {
                    crate::shell::with_com(|| png(Path::new(path), false, index % 2 == 0).is_some())
                })
            })
            .collect();
        assert!(threads.into_iter().all(|thread| thread.join().unwrap()));
    }

    #[test]
    fn makes_png_icons() {
        crate::shell::with_com(|| {
            for (path, is_dir, real) in
                [("x.txt", false, false), ("folder", true, false), ("C:\\Windows\\explorer.exe", false, true)]
            {
                assert!(png(Path::new(path), is_dir, real).unwrap().starts_with(b"\x89PNG"), "{path}");
            }
        });
    }
}
