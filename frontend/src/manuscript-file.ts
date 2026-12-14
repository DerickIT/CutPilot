export const maxManuscriptBytes = 1024 * 1024

export async function readManuscriptFile(file: File): Promise<string> {
  if (!/\.(txt|md)$/i.test(file.name)) throw new Error('请选择 .txt 或 .md 文稿文件。')
  if (file.size > maxManuscriptBytes) throw new Error('文稿文件不能超过 1 MiB。')
  let bytes: ArrayBuffer
  try {
    bytes = await file.arrayBuffer()
  } catch {
    throw new Error('无法读取文稿文件，请重新选择。')
  }
  if (bytes.byteLength > maxManuscriptBytes) throw new Error('文稿文件不能超过 1 MiB。')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('文稿不是有效的 UTF-8，请转换编码后重试。')
  }
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  if (!text.trim()) throw new Error('文稿文件为空或仅包含空白。')
  return text
}
