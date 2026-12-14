import { describe, expect, it, vi } from 'vitest'
import { maxManuscriptBytes, readManuscriptFile } from './manuscript-file'

function file(bytes: Uint8Array, name = '文稿.txt'): File {
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer } as File
}

describe('本地 UTF-8 文稿解码', () => {
  it('保留中文、emoji 和 Markdown 原文，规范 BOM 与换行', async () => {
    const input = new TextEncoder().encode('﻿# 讲解 🙂\r\n第二段\r<script>不执行</script>')
    expect(await readManuscriptFile(file(input, '文稿.MD'))).toBe('# 讲解 🙂\n第二段\n<script>不执行</script>')
  })
  it.each(['', ' \n\t'])('拒绝空白文件 %j', async (text) => {
    await expect(readManuscriptFile(file(new TextEncoder().encode(text)))).rejects.toThrow('空白')
  })
  it('严格拒绝非法 UTF-8', async () => {
    await expect(readManuscriptFile(file(new Uint8Array([0xff, 0xfe, 0x61])))).rejects.toThrow('有效的 UTF-8')
  })
  it('超限或扩展名不符时不读取文件', async () => {
    const arrayBuffer = vi.fn()
    await expect(readManuscriptFile({ name: 'large.txt', size: maxManuscriptBytes + 1, arrayBuffer } as unknown as File)).rejects.toThrow('1 MiB')
    await expect(readManuscriptFile({ name: 'file.html', size: 1, arrayBuffer } as unknown as File)).rejects.toThrow('.txt 或 .md')
    expect(arrayBuffer).not.toHaveBeenCalled()
  })
  it('允许恰好 1 MiB，拒绝读取失败', async () => {
    const bytes = new Uint8Array(maxManuscriptBytes).fill(97)
    expect((await readManuscriptFile(file(bytes))).length).toBe(maxManuscriptBytes)
    await expect(readManuscriptFile({ name: 'bad.txt', size: 1, arrayBuffer: async () => { throw new Error('I/O') } } as unknown as File)).rejects.toThrow('无法读取')
  })
})
