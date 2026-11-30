const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { getPythonExecutable } = require('../utils/toolHelpers');

const PYTHON_BIN = getPythonExecutable();
const REDUCER_SCRIPT = path.join(__dirname, '..', 'utils', 'panCardFileReducer.py');
const TEMP_TEST_DIR = path.join(__dirname, '..', 'uploads', 'temp', 'test_reducer');

if (!fs.existsSync(TEMP_TEST_DIR)) {
  fs.mkdirSync(TEMP_TEST_DIR, { recursive: true });
}

function runReducer(inputFile, outputFile, forcedType = 'auto', maxKb = null) {
  const args = [REDUCER_SCRIPT, inputFile, outputFile, forcedType];
  if (maxKb) args.push(String(maxKb));

  const proc = spawnSync(PYTHON_BIN, args, { encoding: 'utf-8' });
  try {
    return JSON.parse(proc.stdout.trim());
  } catch (e) {
    return { success: false, error: proc.stderr || proc.stdout || e.message };
  }
}

test('Photo Reducer: Compresses JPG larger than 45 KB down to 45 KB or less', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_large_img.jpg');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_large_out.jpg');

  // Create a large image (> 100 KB) using Python
  spawnSync(PYTHON_BIN, [
    '-c',
    `
from PIL import Image
img = Image.new('RGB', (1800, 1400), color=(220, 120, 60))
for y in range(0, 1400, 40):
    for x in range(0, 1800, 40):
        img.paste(((x*2)%255, (y*3)%255, (x+y)%255), (x, y, x+35, y+35))
img.save(r'${testInput}', quality=95)
`
  ]);

  const origSize = fs.statSync(testInput).size;
  assert.ok(origSize > 46080, `Original size (${origSize}) should be > 45 KB`);

  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, true);
  assert.equal(res.fileType, 'image');
  assert.equal(res.format, 'JPEG');
  assert.ok(res.compressedSize <= 46080, `Compressed size (${res.compressedSize}) must be <= 46080 bytes`);
  assert.ok(fs.existsSync(testOutput), 'Output file must exist');
  assert.equal(fs.statSync(testOutput).size, res.compressedSize);

  // Clean up
  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});

test('Photo Reducer: Compresses PNG with transparency to valid JPEG <= 45 KB', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_trans_img.png');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_trans_out.jpg');

  spawnSync(PYTHON_BIN, [
    '-c',
    `
from PIL import Image
img = Image.new('RGBA', (1200, 1200), color=(40, 140, 240, 180))
img.save(r'${testInput}')
`
  ]);

  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, true);
  assert.equal(res.fileType, 'image');
  assert.equal(res.format, 'JPEG');
  assert.ok(res.compressedSize <= 46080, `PNG output (${res.compressedSize}) must be <= 45 KB`);

  // Clean up
  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});

test('PDF Reducer: Compresses multi-page PDF larger than 250 KB down to 250 KB or less', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_large_doc.pdf');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_large_out.pdf');

  // Create a multi-page PDF > 500 KB
  spawnSync(PYTHON_BIN, [
    '-c',
    `
import fitz, io
from PIL import Image

img = Image.new('RGB', (1600, 1600), color=(100, 180, 220))
for y in range(0, 1600, 50):
    for x in range(0, 1600, 50):
        img.paste(((x*4)%255, (y*2)%255, (x+y)%255), (x, y, x+40, y+40))
buf = io.BytesIO()
img.save(buf, format='JPEG', quality=95)
ibytes = buf.getvalue()

doc = fitz.open()
for i in range(3):
    p = doc.new_page(width=595, height=842)
    p.insert_image(fitz.Rect(10, 10, 585, 832), stream=ibytes)
doc.save(r'${testInput}')
doc.close()
`
  ]);

  const origSize = fs.statSync(testInput).size;
  assert.ok(origSize > 256000, `Original PDF size (${origSize}) should be > 250 KB`);

  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, true);
  assert.equal(res.fileType, 'pdf');
  assert.equal(res.format, 'PDF');
  assert.equal(res.pageCount, 3);
  assert.ok(res.compressedSize <= 256000, `Compressed PDF (${res.compressedSize}) must be <= 256000 bytes`);
  assert.ok(fs.existsSync(testOutput), 'Output PDF must exist');

  // Verify PDF integrity with PyMuPDF
  const verifyProc = spawnSync(PYTHON_BIN, [
    '-c',
    `
import fitz
doc = fitz.open(r'${testOutput}')
assert len(doc) == 3, 'Page count mismatch'
doc.close()
print('VALID')
`
  ], { encoding: 'utf-8' });
  assert.match(verifyProc.stdout, /VALID/);

  // Clean up
  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});

test('PDF Reducer: Safely preserves a PDF that is already smaller than 250 KB', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_small_doc.pdf');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_small_out.pdf');

  spawnSync(PYTHON_BIN, [
    '-c',
    `
import fitz
doc = fitz.open()
p = doc.new_page(width=595, height=842)
p.insert_text((50, 50), 'Small sample document')
doc.save(r'${testInput}')
doc.close()
`
  ]);

  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, true);
  assert.equal(res.fileType, 'pdf');
  assert.ok(res.compressedSize <= 256000);

  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});

test('Photo Reducer: Safely handles an image already smaller than 45 KB', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_small_photo.jpg');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_small_photo_out.jpg');

  spawnSync(PYTHON_BIN, [
    '-c',
    `
from PIL import Image
img = Image.new('RGB', (150, 150), color=(100, 200, 100))
img.save(r'${testInput}', quality=80)
`
  ]);

  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, true);
  assert.equal(res.fileType, 'image');
  assert.ok(res.compressedSize <= 46080);

  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});

test('Rejects unsupported file formats with descriptive error', () => {
  const testInput = path.join(TEMP_TEST_DIR, 'test_invalid.txt');
  const testOutput = path.join(TEMP_TEST_DIR, 'test_invalid_out.txt');

  fs.writeFileSync(testInput, 'plain text content');
  const res = runReducer(testInput, testOutput);
  assert.equal(res.success, false);
  assert.match(res.error, /Unsupported file format/);

  try { fs.unlinkSync(testInput); } catch (e) {}
  try { fs.unlinkSync(testOutput); } catch (e) {}
});
