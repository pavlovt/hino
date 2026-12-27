import type { User } from 'tracker-api/client'

declare global {
  namespace App {
    interface PageData {
      user: User | null
    }
  }
}
