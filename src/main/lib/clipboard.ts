import { clipboard, nativeImage } from 'electron'
import sharp from 'sharp'

// Electron 43 的 clipboard.write 是同步接口，且只接受 nativeImage。
// 对 nativeImage 无法解码的格式（如 webp/avif），先用 sharp 转成 PNG 再写入。
export async function writeImageToClipboard(mimeType: string, bytes: Uint8Array): Promise<void> {
  const buffer = Buffer.from(bytes)
  let image = nativeImage.createFromBuffer(buffer)
  if (image.isEmpty()) {
    const png = await sharp(buffer).png().toBuffer()
    image = nativeImage.createFromBuffer(png)
  }
  if (image.isEmpty()) {
    throw new Error(`无法写入剪贴板图片：${mimeType}`)
  }
  clipboard.write({ image })
}
