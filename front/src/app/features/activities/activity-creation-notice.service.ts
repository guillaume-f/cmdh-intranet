import { Injectable } from '@angular/core';

/** One-shot flag: "activity created, pending publication" shown once on the list (US-004 R9, D17). */
@Injectable({ providedIn: 'root' })
export class ActivityCreationNoticeService {
  private pendingPublication = false;

  markPendingPublication(): void {
    this.pendingPublication = true;
  }

  consume(): boolean {
    const value = this.pendingPublication;
    this.pendingPublication = false;
    return value;
  }
}
