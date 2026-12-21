use crate::error::{AppError, AppResult};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, RgbaImage};
use lopdf::dictionary;
use lopdf::{Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Cursor, Write};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CompressionPreset {
    High,
    #[default]
    Balanced,
    Small,
}

impl CompressionPreset {
    pub fn from_str_lossy(raw: &str) -> AppResult<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "high" => Ok(Self::High),
            "balanced" | "" => Ok(Self::Balanced),
            "small" => Ok(Self::Small),
            other => Err(AppError::InvalidInput(format!(
                "Invalid compression preset '{other}'. Expected: high, balanced, small"
            ))),
        }
    }

    pub fn jpeg_quality(self) -> u8 {
        match self {
            Self::High => 92,
            Self::Balanced => 78,
            Self::Small => 58,
        }
    }

    pub fn max_dimension(self) -> u32 {
        match self {
            Self::High => 2800,
            Self::Balanced => 2000,
            Self::Small => 1400,
        }
    }
}

pub struct PreparedPageImage {
    pub jpeg_bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

pub struct PageInput {
    pub bytes: Vec<u8>,
    pub rotation: u16,
}

/// Normalize rotation to one of 0, 90, 180, 270.
pub fn normalize_rotation(rot: i32) -> AppResult<u16> {
    let r = rot.rem_euclid(360);
    match r {
        0 | 90 | 180 | 270 => Ok(r as u16),
        _ => Err(AppError::InvalidInput(format!(
            "Invalid rotation {rot}. Must be 0, 90, 180, or 270"
        ))),
    }
}

/// Decode JPEG/PNG bytes, flatten alpha onto white, rotate, downscale per preset, and encode JPEG.
pub fn prepare_page_image(
    raw_bytes: &[u8],
    rotation: u16,
    preset: CompressionPreset,
) -> AppResult<PreparedPageImage> {
    let img = image::load_from_memory(raw_bytes)
        .map_err(|e| AppError::Pdf(format!("Failed to decode image: {e}")))?;

    let rotated = match rotation % 360 {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    };

    let (w, h) = rotated.dimensions();
    let max_dim = preset.max_dimension();
    let resized = if w > max_dim || h > max_dim {
        rotated.resize(max_dim, max_dim, FilterType::Lanczos3)
    } else {
        rotated
    };

    let rgb = flatten_to_rgb(&resized);
    let (final_w, final_h) = rgb.dimensions();

    let mut jpeg_bytes = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut jpeg_bytes, preset.jpeg_quality());
    encoder
        .encode_image(&DynamicImage::ImageRgb8(rgb))
        .map_err(|e| AppError::Pdf(format!("Failed to encode JPEG: {e}")))?;

    Ok(PreparedPageImage {
        jpeg_bytes,
        width: final_w,
        height: final_h,
    })
}

/// Re-encode an image (with rotation) as JPEG or PNG for optional disk export.
pub fn export_page_image(raw_bytes: &[u8], rotation: u16, format: &str, preset: CompressionPreset) -> AppResult<(Vec<u8>, &'static str)> {
    let fmt = format.trim().to_ascii_lowercase();
    if fmt == "png" {
        let img = image::load_from_memory(raw_bytes)
            .map_err(|e| AppError::Pdf(format!("Failed to decode image: {e}")))?;
        let rotated = match rotation % 360 {
            90 => img.rotate90(),
            180 => img.rotate180(),
            270 => img.rotate270(),
            _ => img,
        };
        let mut out = Cursor::new(Vec::new());
        rotated
            .write_to(&mut out, image::ImageFormat::Png)
            .map_err(|e| AppError::Pdf(format!("Failed to encode PNG: {e}")))?;
        Ok((out.into_inner(), "png"))
    } else {
        let prepared = prepare_page_image(raw_bytes, rotation, preset)?;
        Ok((prepared.jpeg_bytes, "jpg"))
    }
}

fn flatten_to_rgb(img: &DynamicImage) -> image::RgbImage {
    match img {
        DynamicImage::ImageRgb8(rgb) => rgb.clone(),
        _ => {
            let rgba: RgbaImage = img.to_rgba8();
            let (w, h) = rgba.dimensions();
            let mut rgb = image::RgbImage::new(w, h);
            for (x, y, px) in rgba.enumerate_pixels() {
                let a = f32::from(px[3]) / 255.0;
                let r = (f32::from(px[0]) * a + 255.0 * (1.0 - a)).round() as u8;
                let g = (f32::from(px[1]) * a + 255.0 * (1.0 - a)).round() as u8;
                let b = (f32::from(px[2]) * a + 255.0 * (1.0 - a)).round() as u8;
                rgb.put_pixel(x, y, image::Rgb([r, g, b]));
            }
            rgb
        }
    }
}

/// Add a single JPEG image page to `doc`, attaching it under `pages_id`. Returns the new page `ObjectId`.
fn add_jpeg_page_to_doc(
    doc: &mut Document,
    pages_id: ObjectId,
    img: PreparedPageImage,
) -> ObjectId {
    // Fit page within A4-ish point dimensions while preserving aspect ratio (max side 842 pt).
    let (pt_w, pt_h) = if img.width >= img.height {
        let w = 842.0f32;
        let h = (w * (img.height as f32 / img.width.max(1) as f32)).max(1.0);
        (w, h)
    } else {
        let h = 842.0f32;
        let w = (h * (img.width as f32 / img.height.max(1) as f32)).max(1.0);
        (w, h)
    };

    let image_stream = Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => i64::from(img.width),
            "Height" => i64::from(img.height),
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
            "Filter" => "DCTDecode",
        },
        img.jpeg_bytes,
    );
    let image_id = doc.add_object(image_stream);

    let content = format!("q {pt_w:.2} 0 0 {pt_h:.2} 0 0 cm /Im0 Do Q");
    let content_id = doc.add_object(Stream::new(dictionary! {}, content.into_bytes()));

    let resources = dictionary! {
        "XObject" => dictionary! {
            "Im0" => image_id,
        },
    };

    doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), pt_w.into(), pt_h.into()],
        "Resources" => resources,
        "Contents" => content_id,
    })
}

/// Build a multi-page PDF document from raw image bytes and rotations, returning PDF bytes.
pub fn build_pdf_bytes(pages: &[PageInput], preset: CompressionPreset) -> AppResult<Vec<u8>> {
    if pages.is_empty() {
        return Err(AppError::InvalidInput(
            "Cannot build PDF with zero Pages".to_string(),
        ));
    }

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut kids = Vec::with_capacity(pages.len());

    for page in pages {
        let prepared = prepare_page_image(&page.bytes, page.rotation, preset)?;
        let page_id = add_jpeg_page_to_doc(&mut doc, pages_id, prepared);
        kids.push(Object::Reference(page_id));
    }

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Count" => kids.len() as i64,
            "Kids" => kids,
        }),
    );

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| AppError::Pdf(format!("Failed to serialize PDF: {e}")))?;
    Ok(out)
}

/// Build a multi-page PDF and write it atomically to `dest_path`.
pub fn build_pdf_to_file(
    pages: &[PageInput],
    preset: CompressionPreset,
    dest_path: &Path,
) -> AppResult<usize> {
    let bytes = build_pdf_bytes(pages, preset)?;
    atomic_write_file(dest_path, &bytes)?;
    Ok(pages.len())
}

/// Atomically write bytes to `dest_path` using a sibling temp file + `sync_all()` + rename.
pub fn atomic_write_file(dest_path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = dest_path
        .parent()
        .ok_or_else(|| AppError::Io(std::io::Error::new(std::io::ErrorKind::InvalidInput, "No parent directory")))?;
    fs::create_dir_all(parent)?;

    let file_name = dest_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("doc.pdf");
    let tmp_name = format!(".{file_name}.{}.tmp", uuid::Uuid::new_v4().simple());
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut f = File::create(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Io(e));
    }

    // On Windows std::fs::rename replaces an existing file atomically only if not locked,
    // wait: Rust std::fs::rename calls MoveFileExW(MOVEFILE_REPLACE_EXISTING) on Windows.
    if let Err(e) = fs::rename(&tmp_path, dest_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Io(e));
    }

    Ok(())
}

fn save_pdf_atomic(doc: &mut Document, dest_path: &Path) -> AppResult<usize> {
    let count = doc.get_pages().len();
    let mut buf = Vec::new();
    doc.save_to(&mut buf)
        .map_err(|e| AppError::Pdf(format!("Failed to save mutated PDF: {e}")))?;
    atomic_write_file(dest_path, &buf)?;
    Ok(count)
}

fn get_pages_root_id(doc: &Document) -> AppResult<ObjectId> {
    let catalog = doc
        .catalog()
        .map_err(|e| AppError::Pdf(format!("Missing PDF catalog: {e}")))?;
    catalog
        .get(b"Pages")
        .and_then(Object::as_reference)
        .map_err(|e| AppError::Pdf(format!("Missing Pages root in catalog: {e}")))
}

/// Flatten the PDF's `/Pages` tree into `ordered_page_ids` directly under the root `/Pages` node.
fn set_flat_pages(doc: &mut Document, ordered_page_ids: &[ObjectId]) -> AppResult<()> {
    let pages_root_id = get_pages_root_id(doc)?;
    for &page_id in ordered_page_ids {
        if let Ok(dict) = doc.get_object_mut(page_id).and_then(Object::as_dict_mut) {
            dict.set("Parent", pages_root_id);
        }
    }
    let kids: Vec<Object> = ordered_page_ids.iter().map(|id| Object::Reference(*id)).collect();
    let root_dict = doc
        .get_object_mut(pages_root_id)
        .and_then(Object::as_dict_mut)
        .map_err(|e| AppError::Pdf(format!("Invalid Pages root dict: {e}")))?;
    root_dict.set("Type", "Pages");
    root_dict.set("Kids", kids);
    root_dict.set("Count", ordered_page_ids.len() as i64);
    Ok(())
}

/// Return the exact page count of an existing PDF on disk.
pub fn pdf_page_count(pdf_path: &Path) -> AppResult<usize> {
    let doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF '{}': {e}", pdf_path.display())))?;
    Ok(doc.get_pages().len())
}

/// Append one or more images as new pages directly into an existing archived PDF (`lopdf`).
pub fn append_images_to_pdf(
    pdf_path: &Path,
    new_pages: &[PageInput],
    preset: CompressionPreset,
) -> AppResult<usize> {
    if new_pages.is_empty() {
        return Err(AppError::InvalidInput("No pages provided to append".to_string()));
    }
    let mut doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF: {e}")))?;
    let pages_root_id = get_pages_root_id(&doc)?;

    let mut ordered_ids: Vec<ObjectId> = doc.get_pages().into_values().collect();
    for page in new_pages {
        let prepared = prepare_page_image(&page.bytes, page.rotation, preset)?;
        let new_id = add_jpeg_page_to_doc(&mut doc, pages_root_id, prepared);
        ordered_ids.push(new_id);
    }

    set_flat_pages(&mut doc, &ordered_ids)?;
    save_pdf_atomic(&mut doc, pdf_path)
}

/// Append all pages from another PDF file directly into an existing archived PDF (`lopdf`).
pub fn append_pdf_to_pdf(target_pdf: &Path, source_pdf: &Path) -> AppResult<usize> {
    let mut doc = Document::load(target_pdf)
        .map_err(|e| AppError::Pdf(format!("Failed to load target PDF: {e}")))?;
    let mut src = Document::load(source_pdf)
        .map_err(|e| AppError::Pdf(format!("Failed to load source PDF: {e}")))?;

    let src_pages: Vec<ObjectId> = src.get_pages().into_values().collect();
    if src_pages.is_empty() {
        return Err(AppError::InvalidInput("Source PDF has zero pages".to_string()));
    }

    // Renumber source objects to avoid ObjectId collisions with target.
    src.renumber_objects_with(doc.max_id + 1);
    let src_pages_remapped: Vec<ObjectId> = src.get_pages().into_values().collect();

    // Update max_id and copy all source objects except source Catalog and source Pages root.
    let src_catalog = src.catalog().ok().and_then(|_| src.trailer.get(b"Root").ok()).and_then(|o| o.as_reference().ok());
    let src_pages_root = get_pages_root_id(&src).ok();

    for (id, obj) in src.objects {
        if Some(id) == src_catalog || Some(id) == src_pages_root {
            continue;
        }
        doc.objects.insert(id, obj);
        if id.0 > doc.max_id {
            doc.max_id = id.0;
        }
    }

    let mut ordered_ids: Vec<ObjectId> = doc.get_pages().into_values().collect();
    ordered_ids.extend(src_pages_remapped);

    set_flat_pages(&mut doc, &ordered_ids)?;
    save_pdf_atomic(&mut doc, target_pdf)
}

/// Delete 1-indexed pages directly from an existing archived PDF (`lopdf`).
/// Refuses to delete all pages (at least 1 page must remain; use Delete Document instead).
pub fn delete_pdf_pages(pdf_path: &Path, pages_1_indexed: &[u32]) -> AppResult<usize> {
    if pages_1_indexed.is_empty() {
        return Err(AppError::InvalidInput("No page numbers provided to delete".to_string()));
    }
    let mut doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF: {e}")))?;
    let current_pages: BTreeMap<u32, ObjectId> = doc.get_pages();
    let total = current_pages.len() as u32;

    for &p in pages_1_indexed {
        if p == 0 || p > total {
            return Err(AppError::InvalidInput(format!(
                "Page number {p} out of range (1..={total})"
            )));
        }
    }

    let delete_set: std::collections::HashSet<u32> = pages_1_indexed.iter().copied().collect();
    let remaining: Vec<ObjectId> = current_pages
        .into_iter()
        .filter(|(num, _)| !delete_set.contains(num))
        .map(|(_, id)| id)
        .collect();

    if remaining.is_empty() {
        return Err(AppError::InvalidInput(
            "Cannot delete all pages from a Document. Delete the Document instead.".to_string(),
        ));
    }

    set_flat_pages(&mut doc, &remaining)?;
    doc.prune_objects();
    save_pdf_atomic(&mut doc, pdf_path)
}

/// Reorder pages of an existing archived PDF (`lopdf`).
/// `new_order` must be a strict permutation of `1..=page_count` (1-indexed).
pub fn reorder_pdf_pages(pdf_path: &Path, new_order: &[u32]) -> AppResult<usize> {
    let mut doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF: {e}")))?;
    let current_pages: BTreeMap<u32, ObjectId> = doc.get_pages();
    let total = current_pages.len();

    if new_order.len() != total {
        return Err(AppError::InvalidInput(format!(
            "Reorder list length ({}) does not match PDF page count ({total})",
            new_order.len()
        )));
    }

    let mut seen = std::collections::HashSet::with_capacity(total);
    let mut reordered_ids = Vec::with_capacity(total);
    for &p in new_order {
        if p == 0 || (p as usize) > total || !seen.insert(p) {
            return Err(AppError::InvalidInput(format!(
                "Invalid reorder permutation: expected each page in 1..={total} exactly once"
            )));
        }
        let id = current_pages[&p];
        reordered_ids.push(id);
    }

    set_flat_pages(&mut doc, &reordered_ids)?;
    save_pdf_atomic(&mut doc, pdf_path)
}

/// Rotate specific 1-indexed pages inside an existing PDF by updating `/Rotate` attribute atomically.
pub fn rotate_pdf_page(pdf_path: &Path, page_number: u32, delta_degrees: i32) -> AppResult<usize> {
    let mut doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF: {e}")))?;
    let current_pages = doc.get_pages();
    let page_id = current_pages.get(&page_number).copied().ok_or_else(|| {
        AppError::InvalidInput(format!(
            "Page number {page_number} out of range (1..={})",
            current_pages.len()
        ))
    })?;
    let dict = doc
        .get_object_mut(page_id)
        .and_then(Object::as_dict_mut)
        .map_err(|e| AppError::Pdf(format!("Invalid page dict: {e}")))?;
    let current_rot = dict.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0) as i32;
    let new_rot = (current_rot + delta_degrees).rem_euclid(360);
    if !matches!(new_rot, 0 | 90 | 180 | 270) {
        return Err(AppError::InvalidInput(format!("Resulting rotation {new_rot} must be 0/90/180/270")));
    }
    dict.set("Rotate", i64::from(new_rot));
    save_pdf_atomic(&mut doc, pdf_path)
}

/// Try to extract the embedded JPEG bytes for a 1-indexed PDF page (fast thumbnail preview for Archive it-built PDFs).
/// Returns `Ok(None)` if the page is not a simple single DCTDecode JPEG XObject.
pub fn extract_page_jpeg(pdf_path: &Path, page_number: u32) -> AppResult<Option<Vec<u8>>> {
    let doc = Document::load(pdf_path)
        .map_err(|e| AppError::Pdf(format!("Failed to load PDF: {e}")))?;
    let pages = doc.get_pages();
    let page_id = match pages.get(&page_number) {
        Some(id) => *id,
        None => return Ok(None),
    };
    let page_dict = match doc.get_dictionary(page_id) {
        Ok(d) => d,
        Err(_) => return Ok(None),
    };
    let res = match page_dict.get(b"Resources").and_then(|o| match o {
        Object::Reference(id) => doc.get_dictionary(*id),
        Object::Dictionary(d) => Ok(d),
        _ => Err(lopdf::Error::Type),
    }) {
        Ok(r) => r,
        Err(_) => return Ok(None),
    };
    let xobjs = match res.get(b"XObject").and_then(|o| match o {
        Object::Reference(id) => doc.get_dictionary(*id),
        Object::Dictionary(d) => Ok(d),
        _ => Err(lopdf::Error::Type),
    }) {
        Ok(x) => x,
        Err(_) => return Ok(None),
    };
    for (_, val) in xobjs.iter() {
        let stream = match val {
            Object::Reference(id) => doc.get_object(*id).and_then(Object::as_stream).ok(),
            Object::Stream(s) => Some(s),
            _ => None,
        };
        if let Some(s) = stream {
            let is_dct = s
                .dict
                .get(b"Filter")
                .map(|f| match f {
                    Object::Name(n) => n == b"DCTDecode",
                    _ => false,
                })
                .unwrap_or(false);
            if is_dct {
                return Ok(Some(s.content.clone()));
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_png_bytes(r: u8, g: u8, b: u8, w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(w, h, image::Rgb([r, g, b]));
        let mut cursor = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img)
            .write_to(&mut cursor, image::ImageFormat::Png)
            .unwrap();
        cursor.into_inner()
    }

    #[test]
    fn builds_multipage_pdf_with_rotation_and_presets() {
        let tmp = tempfile::tempdir().unwrap();
        let pdf_path = tmp.path().join("doc.pdf");
        let p1 = sample_png_bytes(255, 0, 0, 80, 120);
        let p2 = sample_png_bytes(0, 255, 0, 120, 80);

        let high = build_pdf_bytes(
            &[PageInput { bytes: p1.clone(), rotation: 0 }, PageInput { bytes: p2.clone(), rotation: 90 }],
            CompressionPreset::High,
        )
        .unwrap();
        let small = build_pdf_bytes(
            &[PageInput { bytes: p1.clone(), rotation: 0 }, PageInput { bytes: p2.clone(), rotation: 90 }],
            CompressionPreset::Small,
        )
        .unwrap();

        build_pdf_to_file(
            &[PageInput { bytes: p1, rotation: 0 }, PageInput { bytes: p2, rotation: 90 }],
            CompressionPreset::Balanced,
            &pdf_path,
        )
        .unwrap();

        assert_eq!(pdf_page_count(&pdf_path).unwrap(), 2);
        assert!(high.len() >= small.len());

        // Verify page 2 was rotated 90 degrees (portrait 80x120 from 120x80).
        let img2 = extract_page_jpeg(&pdf_path, 2).unwrap().unwrap();
        let decoded = image::load_from_memory(&img2).unwrap();
        assert_eq!(decoded.dimensions(), (80, 120));
    }

    #[test]
    fn lopdf_append_reorder_and_delete_preserve_integrity() {
        let tmp = tempfile::tempdir().unwrap();
        let pdf_path = tmp.path().join("editable.pdf");
        let p_red = sample_png_bytes(220, 20, 20, 60, 80);
        let p_green = sample_png_bytes(20, 220, 20, 60, 80);
        let p_blue = sample_png_bytes(20, 20, 220, 60, 80);

        build_pdf_to_file(
            &[PageInput { bytes: p_red, rotation: 0 }, PageInput { bytes: p_green, rotation: 0 }],
            CompressionPreset::Balanced,
            &pdf_path,
        )
        .unwrap();
        assert_eq!(pdf_page_count(&pdf_path).unwrap(), 2);

        // Append image page -> 3 pages
        let count = append_images_to_pdf(
            &pdf_path,
            &[PageInput { bytes: p_blue, rotation: 0 }],
            CompressionPreset::Balanced,
        )
        .unwrap();
        assert_eq!(count, 3);
        assert_eq!(pdf_page_count(&pdf_path).unwrap(), 3);

        // Reorder [3, 1, 2] -> blue is now page 1
        let count = reorder_pdf_pages(&pdf_path, &[3, 1, 2]).unwrap();
        assert_eq!(count, 3);
        let first_jpeg = extract_page_jpeg(&pdf_path, 1).unwrap().unwrap();
        let first_img = image::load_from_memory(&first_jpeg).unwrap().to_rgb8();
        let px = first_img.get_pixel(30, 40);
        assert!(px[2] > px[0] && px[2] > px[1], "expected blue page first, got {px:?}");

        // Delete page 2 (was red) -> 2 pages
        let count = delete_pdf_pages(&pdf_path, &[2]).unwrap();
        assert_eq!(count, 2);
        assert_eq!(pdf_page_count(&pdf_path).unwrap(), 2);

        // Cannot delete all remaining pages
        assert!(delete_pdf_pages(&pdf_path, &[1, 2]).is_err());

        // Append another PDF -> 4 pages
        let extra = tmp.path().join("extra.pdf");
        build_pdf_to_file(
            &[
                PageInput { bytes: sample_png_bytes(10, 10, 10, 40, 60), rotation: 0 },
                PageInput { bytes: sample_png_bytes(240, 240, 240, 40, 60), rotation: 0 },
            ],
            CompressionPreset::Small,
            &extra,
        )
        .unwrap();
        let count = append_pdf_to_pdf(&pdf_path, &extra).unwrap();
        assert_eq!(count, 4);
        assert_eq!(pdf_page_count(&pdf_path).unwrap(), 4);
    }
}
