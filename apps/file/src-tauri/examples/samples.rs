//! 앱 시험에 쓸 한글 문서를 만든다: `cargo run --example samples -- <폴더>`
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let folder = std::path::PathBuf::from(std::env::args().nth(1).ok_or("폴더를 지정하세요")?);
    let mut core = rhwp::DocumentCore::new_empty();
    core.create_blank_document_native()?;
    for index in (0..120).rev() {
        core.insert_text_native(0, 0, 0, &format!("{}번째 문단입니다. 나무와 바람을 찾는 시험 문장.", index + 1))?;
        if index > 0 {
            core.split_paragraph_native(0, 0, 0, None)?;
        }
    }
    std::fs::write(folder.join("시험 문서.hwp"), core.export_hwp_native()?)?;
    std::fs::write(folder.join("시험 문서.hwpx"), core.export_hwpx_native()?)?;
    println!("{}쪽", core.page_count());
    Ok(())
}
