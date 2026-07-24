const { parsePgmBuffer, readBinaryFile } = require('./parse-pgm')

/** 与 Web rebuildMapBitmap 一致：原始灰度 + negate 翻转 */
function pgmToRgba(pgm, yamlMeta) {
  const { width, height, data } = pgm
  const negate = yamlMeta && yamlMeta.negate ? 1 : 0
  const rgba = new Uint8ClampedArray(width * height * 4)

  for (let i = 0; i < width * height; i += 1) {
    const gray = negate ? 255 - data[i] : data[i]
    const off = i * 4
    rgba[off] = gray
    rgba[off + 1] = gray
    rgba[off + 2] = gray
    rgba[off + 3] = 255
  }
  return rgba
}

function pgmToPngBase64(pgm, yamlMeta) {
  if (typeof wx === 'undefined' || !wx.createOffscreenCanvas) {
    throw new Error('当前环境不支持 PGM 直读，请升级基础库或使用 PNG')
  }
  const rgba = pgmToRgba(pgm, yamlMeta)
  const canvas = wx.createOffscreenCanvas({ type: '2d', width: pgm.width, height: pgm.height })
  const ctx = canvas.getContext('2d')
  const imgData = ctx.createImageData(pgm.width, pgm.height)
  imgData.data.set(rgba)
  ctx.putImageData(imgData, 0, 0)
  return canvas.toDataURL('image/png').split(',')[1]
}

function writeBase64Png(filePath, base64) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data: base64,
      encoding: 'base64',
      success: () => resolve(filePath),
      fail: (err) => reject(new Error(err.errMsg || '写入 PNG 失败')),
    })
  })
}

function ensureSlamMapDir() {
  const dir = `${wx.env.USER_DATA_PATH}/slam_maps`
  const fs = wx.getFileSystemManager()
  try {
    fs.accessSync(dir)
  } catch {
    fs.mkdirSync(dir, true)
  }
  return dir
}

async function pgmPathToTempPng(pgmPath, yamlMeta, tag) {
  const buffer = await readBinaryFile(pgmPath)
  const pgm = parsePgmBuffer(buffer)
  const base64 = pgmToPngBase64(pgm, yamlMeta)
  const dir = ensureSlamMapDir()
  const filePath = `${dir}/${tag || 'import'}_${Date.now()}.png`
  await writeBase64Png(filePath, base64)
  return { filePath, width: pgm.width, height: pgm.height }
}

async function pgmBufferToTempPng(buffer, yamlMeta, tag) {
  const pgm = parsePgmBuffer(buffer)
  const base64 = pgmToPngBase64(pgm, yamlMeta)
  const dir = ensureSlamMapDir()
  const filePath = `${dir}/${tag || 'import'}_${Date.now()}.png`
  await writeBase64Png(filePath, base64)
  return { filePath, width: pgm.width, height: pgm.height }
}

async function pixelsToTempPng(width, height, pixels, yamlMeta, tag) {
  const pgm = { width, height, data: pixels, maxval: 255 }
  const base64 = pgmToPngBase64(pgm, yamlMeta)
  const dir = ensureSlamMapDir()
  const filePath = `${dir}/${tag || 'snapshot'}_${Date.now()}.png`
  await writeBase64Png(filePath, base64)
  return { filePath, width, height }
}

function readFileBase64(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(res.data),
      fail: (err) => reject(new Error(err.errMsg || '读取文件失败')),
    })
  })
}

module.exports = {
  pgmToRgba,
  pgmToPngBase64,
  pgmPathToTempPng,
  pgmBufferToTempPng,
  pixelsToTempPng,
  writeBase64Png,
  ensureSlamMapDir,
  readFileBase64,
}
