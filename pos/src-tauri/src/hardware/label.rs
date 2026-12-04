// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

//! A price label on the receipt printer, as the head's own dots (clothing L2b,
//! `TechDocs/POS_CLOTHING.md`).
//!
//! Every other document here is text the printer sets in its own font. A price
//! label cannot be: it has a barcode whose bars must be whole dots wide, type
//! in four sizes, and it may be turned a quarter. So the till draws it
//! (`pos/src/lib/labelPaint.ts`) and this command only carries the picture:
//! one bit per dot, wrapped in the raster command every ESC/POS printer has
//! (`GS v 0`), then blank rows up to the next gap, then a cut.
//!
//! Why not the print dialog, which is how labels went before: the webview does
//! not honour `@page size`, so the driver got an ordinary page and scaled it.
//! A raw job has nobody in between to scale anything.
//!
//! The paper is moved by raster rows only — the feed after the picture is
//! blank rows, not `ESC J`. A row is one dot of the head on every printer;
//! what `ESC J n` means depends on the motion units a model starts with.
//!
//! The cut is `GS V 0`: cut where the paper stands. The receipts' `GS V 65 0`
//! first feeds the paper by the printer's own head-to-knife distance, which on
//! a roll of labels would add an unknown length to every label and walk the
//! cut out of the gap; the till counts that distance itself.
//!
//! One job is one label. The till sends them one after another, each with its
//! own cut, so a run of five is five jobs in the spooler's queue.

use base64::Engine as _;
use serde::Deserialize;

use crate::hardware::receipt::send_raw;

/// A 4-inch head; nothing the tills print labels on is wider.
pub(crate) const MAX_WIDTH_DOTS: u32 = 832;
/// 200 mm — the longest label the settings accept.
pub(crate) const MAX_IMAGE_ROWS: u32 = 1600;
/// 150 mm: the gap, the way to the knife, and «Подати й відрізати» lining a roll up.
pub(crate) const MAX_FEED_ROWS: u32 = 1200;

/// Rows per `GS v 0`. The command takes far more, but cheap printers buffer
/// one image whole before printing it and stall on a tall one; 30 mm at a time
/// is within what every model we have met takes, and consecutive bands join
/// without a seam because nothing but rows moves the paper.
const BAND_ROWS: usize = 240;

#[derive(Deserialize)]
pub struct LabelJob {
    /// Dots in a row: a multiple of 8, at most the head's width.
    pub width_dots: u32,
    /// Rows of the picture in `data`.
    #[serde(default)]
    pub rows: u32,
    /// Base64 of `rows × width_dots / 8` bytes, the leftmost dot in the high
    /// bit, 1 = black.
    #[serde(default)]
    pub data: String,
    /// Blank rows after the picture.
    #[serde(default)]
    pub feed_rows: u32,
    /// Cut once everything above is through.
    #[serde(default)]
    pub cut: bool,
}

/// The job's bytes. Pure, so the tests can read them.
pub(crate) fn label_bytes(
    width_dots: u32,
    rows: u32,
    image: &[u8],
    feed_rows: u32,
    cut: bool,
) -> Result<Vec<u8>, String> {
    if width_dots == 0 || width_dots % 8 != 0 || width_dots > MAX_WIDTH_DOTS {
        return Err(format!("Ширина наліпки в точках має бути кратна 8 і не більша за {MAX_WIDTH_DOTS}"));
    }
    if rows > MAX_IMAGE_ROWS {
        return Err(format!("Наліпка задовга: {rows} рядків, найбільше {MAX_IMAGE_ROWS}"));
    }
    if feed_rows > MAX_FEED_ROWS {
        return Err(format!("Завелика подача: {feed_rows} рядків, найбільше {MAX_FEED_ROWS}"));
    }
    if rows == 0 && feed_rows == 0 && !cut {
        return Err("Порожнє завдання: нема чого друкувати".into());
    }
    let stride = (width_dots / 8) as usize;
    if image.len() != stride * rows as usize {
        return Err(format!(
            "Зображення наліпки не того розміру: {} байт, а {rows} рядків по {stride} — це {}",
            image.len(),
            stride * rows as usize
        ));
    }

    let total_rows = (rows + feed_rows) as usize;
    let mut bytes = Vec::with_capacity(2 + image.len() + stride * feed_rows as usize + 16 * (total_rows / BAND_ROWS + 1) + 3);
    // ESC @ — whatever the last receipt left set (alignment, line spacing,
    // double size) does not apply to this job.
    bytes.extend_from_slice(&[0x1B, 0x40]);

    let mut done = 0usize;
    while done < total_rows {
        let band = BAND_ROWS.min(total_rows - done);
        // GS v 0 m xL xH yL yH: m = 0 (one dot of the picture is one dot of
        // the head), x in bytes, y in rows.
        bytes.extend_from_slice(&[
            0x1D,
            0x76,
            0x30,
            0x00,
            (stride & 0xFF) as u8,
            (stride >> 8) as u8,
            (band & 0xFF) as u8,
            (band >> 8) as u8,
        ]);
        for row in done..done + band {
            if row < rows as usize {
                bytes.extend_from_slice(&image[row * stride..(row + 1) * stride]);
            } else {
                bytes.resize(bytes.len() + stride, 0);
            }
        }
        done += band;
    }

    if cut {
        bytes.extend_from_slice(&[0x1D, 0x56, 0x00]);
    }
    Ok(bytes)
}

/// Print one label — or, with no rows of picture, just move the roll and cut
/// it — on a named OS printer.
///
/// The checklist of TechDocs/POS_MODULE_TAURI_CAPABILITIES.md §7: the
/// arguments are a printer's name and a bounded picture; no path is read or
/// written, there is no network, and the device is the printer the host
/// names, as for every print command. What is new is that the content is a
/// picture rather than text, so nothing here can refuse a picture OF a
/// receipt the way `print_slip` refuses its words — which widens nothing in
/// practice: `print_receipt` already prints a receipt of the caller's making.
#[tauri::command]
pub fn print_label(printer_name: String, label: LabelJob) -> Result<(), String> {
    let image = base64::engine::general_purpose::STANDARD
        .decode(label.data.as_bytes())
        .map_err(|_| "Зображення наліпки пошкоджене".to_string())?;
    let bytes = label_bytes(label.width_dots, label.rows, &image, label.feed_rows, label.cut)?;
    send_raw(&printer_name, &bytes, "Цінник")
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: u32 = 576;
    const STRIDE: usize = 72;

    fn image(rows: usize) -> Vec<u8> {
        // Every row is its own number, so a test can tell which row landed where.
        (0..rows).flat_map(|r| vec![(r % 251) as u8 + 1; STRIDE]).collect()
    }

    /// The bands of a job: (rows, first byte of each row).
    fn bands(bytes: &[u8]) -> Vec<(usize, Vec<u8>)> {
        let mut out = Vec::new();
        let mut at = 2;
        while at + 8 <= bytes.len() && bytes[at..at + 4] == [0x1D, 0x76, 0x30, 0x00] {
            let stride = bytes[at + 4] as usize | (bytes[at + 5] as usize) << 8;
            let rows = bytes[at + 6] as usize | (bytes[at + 7] as usize) << 8;
            assert_eq!(stride, STRIDE);
            at += 8;
            out.push((rows, (0..rows).map(|r| bytes[at + r * stride]).collect()));
            at += rows * stride;
        }
        assert!(bytes.len() - at <= 3, "nothing but the cut follows the last band");
        out
    }

    #[test]
    fn a_label_is_reset_picture_feed_and_a_cut_in_place() {
        let bytes = label_bytes(HEAD, 100, &image(100), 108, true).unwrap();
        assert_eq!(&bytes[..2], &[0x1B, 0x40]);
        // GS V 0 — never the feeding cut the receipts use.
        assert_eq!(&bytes[bytes.len() - 3..], &[0x1D, 0x56, 0x00]);
        let bands = bands(&bytes);
        assert_eq!(bands.len(), 1);
        let (rows, firsts) = &bands[0];
        assert_eq!(*rows, 208, "the paper moves exactly picture + feed rows");
        assert_eq!(firsts[0], 1);
        assert_eq!(firsts[99], 100);
        assert!(firsts[100..].iter().all(|b| *b == 0), "the feed is blank rows");
        assert_eq!(bytes.len(), 2 + 8 + 208 * STRIDE + 3);
    }

    #[test]
    fn a_tall_label_goes_in_bands_that_add_up_to_the_same_rows() {
        let bytes = label_bytes(HEAD, 500, &image(500), 77, true).unwrap();
        let bands = bands(&bytes);
        assert_eq!(bands.iter().map(|b| b.0).collect::<Vec<_>>(), vec![240, 240, 97]);
        let firsts: Vec<u8> = bands.into_iter().flat_map(|b| b.1).collect();
        for (row, first) in firsts.iter().enumerate().take(500) {
            assert_eq!(*first, (row % 251) as u8 + 1, "row {row} is where it was drawn");
        }
        assert!(firsts[500..].iter().all(|b| *b == 0));
    }

    #[test]
    fn lining_the_roll_up_is_a_feed_and_a_cut_with_no_picture() {
        let bytes = label_bytes(HEAD, 0, &[], 40, true).unwrap();
        assert_eq!(bands(&bytes).iter().map(|b| b.0).sum::<usize>(), 40);
        assert_eq!(&bytes[bytes.len() - 3..], &[0x1D, 0x56, 0x00]);
        // A cut alone is a job too.
        assert_eq!(label_bytes(HEAD, 0, &[], 0, true).unwrap(), vec![0x1B, 0x40, 0x1D, 0x56, 0x00]);
    }

    #[test]
    fn without_a_cut_nothing_follows_the_rows() {
        let bytes = label_bytes(HEAD, 8, &image(8), 0, false).unwrap();
        assert_eq!(bytes.len(), 2 + 8 + 8 * STRIDE);
    }

    #[test]
    fn it_refuses_what_is_not_a_label() {
        assert!(label_bytes(577, 1, &[0; 72], 0, true).is_err(), "a width that is not whole bytes");
        assert!(label_bytes(0, 0, &[], 0, true).is_err());
        assert!(label_bytes(MAX_WIDTH_DOTS + 8, 0, &[], 0, true).is_err());
        assert!(label_bytes(HEAD, MAX_IMAGE_ROWS + 1, &[], 0, true).is_err());
        assert!(label_bytes(HEAD, 0, &[], MAX_FEED_ROWS + 1, true).is_err());
        assert!(label_bytes(HEAD, 2, &[0; 72], 0, true).is_err(), "fewer bytes than the rows say");
        assert!(label_bytes(HEAD, 0, &[], 0, false).is_err(), "nothing to do");
    }
}
