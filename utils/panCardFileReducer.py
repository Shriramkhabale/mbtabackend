"""
MB Mitra — Pan Card Photo & PDF Reducer Engine
Automated file type detection and precision size reduction:
- Photo / Image: Maximum 45 KB (46,080 bytes)
- PDF Document: Maximum 250 KB (256,000 bytes)

Zero external API calls. 100% local processing using PIL & PyMuPDF (fitz).
Strictly enforces size limits and verifies output integrity.
"""

import sys
import os
import io
import json
import shutil
from PIL import Image

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None

MAX_IMAGE_BYTES = 45 * 1024   # 46,080 bytes
MAX_PDF_BYTES = 250 * 1024    # 256,000 bytes


def detect_file_type(file_path):
    """
    Detects whether file is an image or PDF using magic bytes and extension.
    """
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found: {file_path}")

    with open(file_path, "rb") as f:
        header = f.read(16)

    # Magic byte checks
    if header.startswith(b"%PDF"):
        return "pdf"
    if header.startswith(b"\xff\xd8\xff"):
        return "image"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image"
    if header.startswith(b"RIFF") and len(header) >= 12 and header[8:12] == b"WEBP":
        return "image"
    if header.startswith(b"BM"):
        return "image"
    if header.startswith(b"II*\x00") or header.startswith(b"MM\x00*"):
        return "image"

    # Fallback to extension
    ext = os.path.splitext(file_path)[1].lower()
    if ext == ".pdf":
        return "pdf"
    if ext in [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff", ".jfif"]:
        return "image"

    return "unsupported"


def compress_image(input_path, output_path, max_bytes=MAX_IMAGE_BYTES):
    """
    Compresses image to <= max_bytes (45 KB) while preserving aspect ratio.
    """
    orig_size = os.path.getsize(input_path)

    try:
        with Image.open(input_path) as src_img:
            # Handle EXIF orientation
            try:
                from PIL import ImageOps
                img = ImageOps.exif_transpose(src_img)
            except Exception:
                img = src_img.copy()

            orig_w, orig_h = img.size
            aspect_ratio = orig_w / float(orig_h)

            # Convert to RGB (handle transparent PNGs by painting on white background)
            if img.mode in ("RGBA", "LA", "P"):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                if img.mode == "P":
                    img = img.convert("RGBA")
                if "A" in img.getbands():
                    bg.paste(img, mask=img.getchannel("A"))
                else:
                    bg.paste(img)
                work_img = bg
            elif img.mode != "RGB":
                work_img = img.convert("RGB")
            else:
                work_img = img.copy()

    except Exception as e:
        raise ValueError(f"Unable to read image file: {str(e)}")

    # If already smaller than max_bytes, check if a light save keeps it small
    if orig_size <= max_bytes:
        test_buf = io.BytesIO()
        work_img.save(test_buf, format="JPEG", quality=90, optimize=True)
        if len(test_buf.getvalue()) <= max_bytes:
            with open(output_path, "wb") as f_out:
                f_out.write(test_buf.getvalue())
            final_size = os.path.getsize(output_path)
            return {
                "success": True,
                "fileType": "image",
                "format": "JPEG",
                "originalSize": orig_size,
                "compressedSize": final_size,
                "sizeReduced": max(0, orig_size - final_size),
                "reductionPercent": round(max(0, (orig_size - final_size) / orig_size) * 100, 1) if orig_size > 0 else 0,
                "dimensions": {"width": work_img.width, "height": work_img.height},
                "maxAllowed": max_bytes,
                "message": "Image was already within 45 KB limit. Optimized and verified."
            }

    # Iterative multi-pass compression
    curr_w, curr_h = work_img.size
    best_data = None
    best_dims = (curr_w, curr_h)

    # We scale down proportionally if quality reduction alone is insufficient
    scale_factor = 1.0
    for scale_step in range(12):  # up to 12 resize steps
        cur_w_scaled = max(100, int(orig_w * scale_factor))
        cur_h_scaled = max(100, int(orig_h * scale_factor))

        if scale_factor < 0.99:
            resized_img = work_img.resize((cur_w_scaled, cur_h_scaled), Image.Resampling.LANCZOS)
        else:
            resized_img = work_img

        # Try qualities from 85 down to 25
        for q in [85, 78, 70, 62, 55, 48, 42, 36, 30, 25]:
            buf = io.BytesIO()
            resized_img.save(buf, format="JPEG", quality=q, optimize=True)
            data = buf.getvalue()
            if len(data) <= max_bytes:
                best_data = data
                best_dims = (resized_img.width, resized_img.height)
                break

        if best_data is not None:
            break

        # Reduce dimensions by 15% for next round
        scale_factor *= 0.85

    if best_data is None:
        # Fallback extreme attempt: 300px max dimension, quality 20
        max_dim = 300
        if orig_w > orig_h:
            fw, fh = max_dim, max(80, int(max_dim / aspect_ratio))
        else:
            fh, fw = max_dim, max(80, int(max_dim * aspect_ratio))
        tiny_img = work_img.resize((fw, fh), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        tiny_img.save(buf, format="JPEG", quality=20, optimize=True)
        if len(buf.getvalue()) <= max_bytes:
            best_data = buf.getvalue()
            best_dims = (fw, fh)

    if best_data is None or len(best_data) > max_bytes:
        raise ValueError("Could not compress image within 45 KB without severe visual corruption.")

    with open(output_path, "wb") as f_out:
        f_out.write(best_data)

    final_size = os.path.getsize(output_path)
    if final_size > max_bytes:
        raise ValueError(f"Compression validation failed: output ({final_size} bytes) exceeds {max_bytes} bytes.")

    # Verify output can be read as a valid image
    with Image.open(output_path) as ver_img:
        ver_img.verify()

    return {
        "success": True,
        "fileType": "image",
        "format": "JPEG",
        "originalSize": orig_size,
        "compressedSize": final_size,
        "sizeReduced": max(0, orig_size - final_size),
        "reductionPercent": round(max(0, (orig_size - final_size) / orig_size) * 100, 1) if orig_size > 0 else 0,
        "dimensions": {"width": best_dims[0], "height": best_dims[1]},
        "maxAllowed": max_bytes,
        "message": "Successfully reduced image within 45 KB limit."
    }


def compress_pdf(input_path, output_path, max_bytes=MAX_PDF_BYTES):
    """
    Compresses PDF to <= max_bytes (250 KB) while preserving page count, order, layout, and readability.
    """
    if fitz is None:
        raise RuntimeError("PyMuPDF (fitz) is required for PDF compression.")

    orig_size = os.path.getsize(input_path)

    try:
        doc = fitz.open(input_path)
    except Exception as e:
        raise ValueError(f"Could not open PDF file. The file may be corrupted: {str(e)}")

    if doc.is_encrypted:
        doc.close()
        raise ValueError("This PDF is password protected. Please unlock it before compressing.")

    page_count = len(doc)
    if page_count == 0:
        doc.close()
        raise ValueError("The PDF document contains no pages.")

    # If already <= max_bytes, try lossless clean/deflate first
    if orig_size <= max_bytes:
        doc.save(output_path, garbage=4, deflate=True)
        doc.close()
        final_size = os.path.getsize(output_path)
        if final_size > orig_size:
            # If deflation somehow grew, keep original
            shutil.copyfile(input_path, output_path)
            final_size = orig_size

        return {
            "success": True,
            "fileType": "pdf",
            "format": "PDF",
            "originalSize": orig_size,
            "compressedSize": final_size,
            "sizeReduced": max(0, orig_size - final_size),
            "reductionPercent": round(max(0, (orig_size - final_size) / orig_size) * 100, 1) if orig_size > 0 else 0,
            "pageCount": page_count,
            "maxAllowed": max_bytes,
            "message": "PDF was already within 250 KB limit. Cleaned and verified."
        }

    # Pass 0: Try lossless deflation first (preserves 100% vector text, fonts, and images)
    doc.save(output_path, garbage=4, deflate=True)
    deflated_size = os.path.getsize(output_path)
    if deflated_size <= max_bytes:
        doc.close()
        return {
            "success": True,
            "fileType": "pdf",
            "format": "PDF",
            "originalSize": orig_size,
            "compressedSize": deflated_size,
            "sizeReduced": max(0, orig_size - deflated_size),
            "reductionPercent": round(max(0, (orig_size - deflated_size) / orig_size) * 100, 1) if orig_size > 0 else 0,
            "pageCount": page_count,
            "maxAllowed": max_bytes,
            "message": "Successfully compressed PDF within 250 KB limit."
        }
    doc.close()

    # Strategy 1: Recompress embedded images using page.replace_image()
    # Preserves all PDF text layers, fonts, form fields, and vector geometries perfectly
    img_candidates = [
        (1400, 75),
        (1200, 65),
        (1050, 55),
        (950, 50),
        (850, 42),
        (750, 36),
        (650, 30),
        (550, 25),
    ]

    for max_dim, q_img in img_candidates:
        doc_work = fitz.open(input_path)
        has_any_image = False
        recompressed_any = False
        processed_xrefs = set()

        for page in doc_work:
            for img_info in page.get_images(full=True):
                xref = img_info[0]
                has_any_image = True
                if xref in processed_xrefs:
                    continue
                processed_xrefs.add(xref)

                try:
                    base_img = doc_work.extract_image(xref)
                    if not base_img:
                        continue
                    image_bytes = base_img["image"]
                    pil_img = Image.open(io.BytesIO(image_bytes))

                    # Safely composite transparent / palette images onto white background
                    if pil_img.mode in ("RGBA", "LA", "P"):
                        bg = Image.new("RGB", pil_img.size, (255, 255, 255))
                        if pil_img.mode == "P":
                            pil_img = pil_img.convert("RGBA")
                        if "A" in pil_img.getbands():
                            bg.paste(pil_img, mask=pil_img.getchannel("A"))
                        else:
                            bg.paste(pil_img)
                        pil_img = bg
                    elif pil_img.mode != "RGB":
                        pil_img = pil_img.convert("RGB")

                    w, h = pil_img.size
                    if max(w, h) > max_dim:
                        scale = float(max_dim) / max(w, h)
                        new_w = max(50, int(w * scale))
                        new_h = max(50, int(h * scale))
                        pil_img = pil_img.resize((new_w, new_h), Image.Resampling.LANCZOS)

                    buf = io.BytesIO()
                    pil_img.save(buf, format="JPEG", quality=q_img, optimize=True)
                    new_bytes = buf.getvalue()

                    # Use page.replace_image to update object stream and dictionary (dimensions, /Filter /DCTDecode)
                    page.replace_image(xref, stream=new_bytes)
                    recompressed_any = True
                except Exception:
                    pass

        if not has_any_image:
            doc_work.close()
            break

        if recompressed_any:
            doc_work.save(output_path, garbage=4, deflate=True)
            doc_work.close()

            if os.path.exists(output_path) and os.path.getsize(output_path) <= max_bytes:
                final_size = os.path.getsize(output_path)
                # Verify validity
                vdoc = fitz.open(output_path)
                assert len(vdoc) == page_count
                vdoc.close()
                return {
                    "success": True,
                    "fileType": "pdf",
                    "format": "PDF",
                    "originalSize": orig_size,
                    "compressedSize": final_size,
                    "sizeReduced": orig_size - final_size,
                    "reductionPercent": round(((orig_size - final_size) / orig_size) * 100, 1),
                    "pageCount": page_count,
                    "maxAllowed": max_bytes,
                    "message": "Successfully compressed PDF within 250 KB limit."
                }
        else:
            doc_work.close()

    # Strategy 2: Multi-pass page rasterization & downsampling
    # Used when PDF consists of dense scans, un-extractable vector art, or heavy drawings
    doc_orig = fitz.open(input_path)
    dpi_candidates = [140, 120, 100, 90, 75, 60]

    for dpi in dpi_candidates:
        new_doc = fitz.open()
        total_estimated_budget = max_bytes * 0.90
        per_page_budget = total_estimated_budget / page_count

        q_page = 65 if per_page_budget > 35000 else (50 if per_page_budget > 20000 else 35)

        for p_idx in range(page_count):
            page = doc_orig[p_idx]
            rect = page.rect
            pix = page.get_pixmap(dpi=dpi, alpha=False)
            p_bytes = pix.tobytes("jpeg", jpg_quality=q_page)

            new_page = new_doc.new_page(width=rect.width, height=rect.height)
            new_page.insert_image(rect, stream=p_bytes)

        new_doc.save(output_path, garbage=4, deflate=True)
        new_doc.close()

        if os.path.exists(output_path) and os.path.getsize(output_path) <= max_bytes:
            doc_orig.close()
            final_size = os.path.getsize(output_path)
            vdoc = fitz.open(output_path)
            assert len(vdoc) == page_count
            vdoc.close()
            return {
                "success": True,
                "fileType": "pdf",
                "format": "PDF",
                "originalSize": orig_size,
                "compressedSize": final_size,
                "sizeReduced": orig_size - final_size,
                "reductionPercent": round(((orig_size - final_size) / orig_size) * 100, 1),
                "pageCount": page_count,
                "maxAllowed": max_bytes,
                "message": "Successfully compressed PDF within 250 KB limit."
            }

    doc_orig.close()

    # If even at lowest candidate it is oversized:
    final_size = os.path.getsize(output_path) if os.path.exists(output_path) else orig_size
    if final_size > max_bytes:
        if os.path.exists(output_path):
            try:
                os.remove(output_path)
            except Exception:
                pass
        raise ValueError(
            f"The uploaded PDF has too many pages ({page_count}) to safely reach the 250 KB limit without unreadable document degradation."
        )


def main():
    if len(sys.argv) < 3:
        print(json.dumps({
            "success": False,
            "error": "Usage: python panCardFileReducer.py <input_file> <output_file> [file_type] [max_kb]"
        }))
        sys.exit(1)

    input_file = sys.argv[1]
    output_file = sys.argv[2]
    forced_type = sys.argv[3].lower() if len(sys.argv) > 3 else "auto"
    max_kb = int(sys.argv[4]) if len(sys.argv) > 4 else None

    try:
        # Detect or use forced type
        if forced_type in ["image", "photo", "img"]:
            file_type = "image"
        elif forced_type in ["pdf", "doc"]:
            file_type = "pdf"
        else:
            file_type = detect_file_type(input_file)

        if file_type == "unsupported":
            print(json.dumps({
                "success": False,
                "error": "Unsupported file format. Please upload a JPG, JPEG, PNG, WEBP image or a PDF document."
            }))
            sys.exit(1)

        if file_type == "image":
            target_limit = (max_kb * 1024) if max_kb else MAX_IMAGE_BYTES
            res = compress_image(input_file, output_file, max_bytes=target_limit)
        else:
            target_limit = (max_kb * 1024) if max_kb else MAX_PDF_BYTES
            res = compress_pdf(input_file, output_file, max_bytes=target_limit)

        print(json.dumps(res))
        sys.exit(0)

    except Exception as e:
        print(json.dumps({
            "success": False,
            "error": str(e)
        }))
        sys.exit(1)


if __name__ == "__main__":
    main()
