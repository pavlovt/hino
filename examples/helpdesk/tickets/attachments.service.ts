import { randomUUID } from 'node:crypto'
import { Injectable, inject } from 'hinojs'
import { Storage } from 'hinojs/storage'
import { Repository } from '../database.js'

export interface Kept {
  key: string
  name: string
  size: number
}

@Injectable()
export class AttachmentService extends Repository('attachments') {
  private files = inject(Storage)

  /**
   * Stores the files, then runs `work`, which writes their rows. The storage takes no part in a
   * transaction, so when the work fails, what was stored is removed again.
   */
  async keep<T>(files: File[], work: (kept: Kept[]) => Promise<T>): Promise<T> {
    const kept: Kept[] = []
    try {
      for (const file of files) {
        const key = `attachments/${randomUUID()}`
        // The type that the client names is not kept: every file goes back as bytes to be saved.
        await this.files.put(key, file.stream())
        const name = [...file.name.replace(/\p{Cc}/gu, '')].slice(0, 200).join('') || 'file'
        kept.push({ key, name, size: file.size })
      }
      return await work(kept)
    } catch (error) {
      for (const { key } of kept) await this.files.delete(key)
      throw error
    }
  }

  open(key: string) {
    return this.files.get(key)
  }
}
